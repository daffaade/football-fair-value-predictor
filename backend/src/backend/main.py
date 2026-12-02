from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from backend.config import CORS_ORIGINS, DATA_PATH, MODELS_DIR, RAW_PLAYERS_PATH
from backend.schemas import (
    HealthResponse,
    PlayerImageResponse,
    PlayerPredictResponse,
    PlayerRecord,
    PlayersListResponse,
    PredictRequest,
    PredictResponse,
    ValuationStatus,
    PlayerSuggestionsResponse,
)
from backend.services.predictor import FairValueService


@asynccontextmanager
async def lifespan(app: FastAPI):
    service = FairValueService()
    service.load(
        models_dir=MODELS_DIR,
        data_path=DATA_PATH,
        raw_players_path=RAW_PLAYERS_PATH,
    )
    app.state.service = service
    yield


app = FastAPI(
    title="Football Fair Market Value API",
    version="0.1.0",
    description="FastAPI backend serving Fair Market Value predictions, 3-model comparisons, valuation detection, and SHAP explainability.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    # Raw JSON can parse 1e309/NaN as non-finite values; never echo them into a JSON error response.
    return JSONResponse(status_code=422, content={'detail': [
        {key: error[key] for key in ('loc', 'msg', 'type')} for error in exc.errors()
    ]})


def _get_service(request: Request) -> FairValueService:
    return request.app.state.service


@app.get("/health", response_model=HealthResponse)
def health(request: Request) -> HealthResponse:
    service = _get_service(request)
    return HealthResponse(
        status="ok",
        models_loaded=service.loaded,
        best_model=str(service.metadata.get("best_model_name", "")),
        total_players=len(service.players_df),
    )


@app.get("/metadata")
def metadata(request: Request) -> dict[str, Any]:
    return _get_service(request).get_metadata()


@app.get("/players", response_model=PlayersListResponse)
def list_players(
    request: Request,
    search: str | None = Query(default=None),
    position: str | None = Query(default=None),
    league_group: str | None = Query(default=None),
    status: ValuationStatus | None = Query(default=None),
    is_top5_league: int | None = Query(default=None, ge=0, le=1),
    max_age: float | None = Query(default=None, ge=14, le=55),
    max_contract_months: float | None = Query(default=None, ge=0, allow_inf_nan=False),
    fair_margin_pct: float = Query(default=10.0, ge=0, le=100),
    sort_by: Literal[
        "market_value_in_eur",
        "predicted_value_eur",
        "diff_eur",
        "diff_pct",
        "age",
        "name",
        "total_minutes",
    ] = Query(default="market_value_in_eur"),
    order: Literal["asc", "desc"] = Query(default="desc"),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> PlayersListResponse:
    return _get_service(request).list_players(
        search=search,
        position=position,
        league_group=league_group,
        status=status,
        is_top5_league=is_top5_league,
        max_age=max_age,
        max_contract_months=max_contract_months,
        fair_margin_pct=fair_margin_pct,
        sort_by=sort_by,
        order=order,
        limit=limit,
        offset=offset,
    )


@app.get('/players/suggestions', response_model=PlayerSuggestionsResponse)
def suggest_players(request: Request, search: str = Query(min_length=1, max_length=100), limit: int = Query(default=8, ge=1, le=10)):
    return _get_service(request).suggest_players(search, limit)


@app.get("/players/{player_id}", response_model=PlayerRecord)
def get_player(
    player_id: int,
    request: Request,
    fair_margin_pct: float = Query(default=10.0, ge=0, le=100),
) -> PlayerRecord:
    player = _get_service(request).get_player(
        player_id, fair_margin_pct=fair_margin_pct
    )
    if player is None:
        raise HTTPException(status_code=404, detail=f"Player {player_id} not found")
    return player


@app.get("/players/{player_id}/image", response_model=PlayerImageResponse)
def get_player_image(player_id: int, request: Request) -> PlayerImageResponse:
    image = _get_service(request).get_player_image(player_id)
    if image is None:
        raise HTTPException(status_code=404, detail=f"Player {player_id} not found")
    return image


@app.post("/predict", response_model=PredictResponse)
def predict(payload: PredictRequest, request: Request) -> PredictResponse:
    service = _get_service(request)
    features = payload.model_dump(include=set(service.feature_cols))
    return service.predict(
        features=features,
        actual_market_value_eur=payload.actual_market_value_eur,
        fair_margin_pct=payload.fair_margin_pct,
        include_shap=payload.include_shap,
    )


@app.get("/players/{player_id}/predict", response_model=PlayerPredictResponse)
def predict_player(
    player_id: int,
    request: Request,
    fair_margin_pct: float = Query(default=10.0, ge=0, le=100),
    include_shap: bool = Query(default=True),
) -> PlayerPredictResponse:
    service = _get_service(request)
    result = service.predict_player(player_id, fair_margin_pct, include_shap)
    if result is None:
        raise HTTPException(status_code=404, detail=f"Player {player_id} not found")
    return result
