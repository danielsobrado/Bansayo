use super::{Api, control_error, failure, local_peer};
use axum::{
    Json,
    extract::{Request, State},
    response::{IntoResponse, Response},
};
use bansayo_contracts::{ApiErrorCode, ApiResponse, DeviceId, EngineMode};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Action {
    StartCalibration { ids: Vec<DeviceId> },
    Capture { floor: bool, validation: bool },
    Solve { square_m: f64 },
    Apply,
    StartTiming { ids: Vec<DeviceId> },
    FinishTiming,
    PayloadRates,
}

pub async fn action(State(api): State<Api>, request: Request) -> Response {
    if !local_peer(&request) {
        return failure(ApiErrorCode::Unauthorized, "Camera lab is local-only.");
    }
    if matches!(api.streams.state.borrow().engine.mode, EngineMode::Replay) {
        return failure(ApiErrorCode::Conflict, "Camera lab requires live mode.");
    }
    let Ok(bytes) = axum::body::to_bytes(request.into_body(), 16 * 1024).await else {
        return failure(ApiErrorCode::InvalidRequest, "Invalid camera lab request.");
    };
    let Ok(action) = serde_json::from_slice::<Action>(&bytes) else {
        return failure(ApiErrorCode::InvalidRequest, "Invalid camera lab action.");
    };
    if matches!(action, Action::Apply) {
        return match api.camera_lab.solved_profiles() {
            Ok(profiles) => match api.client.import(profiles).await {
                Ok(data) => Json(ApiResponse::ok(data)).into_response(),
                Err(error) => control_error(error),
            },
            Err(error) => failure(ApiErrorCode::Conflict, &error),
        };
    }
    let lab = api.camera_lab.clone();
    let data_dir = api.data_dir.clone();
    let result = tokio::task::spawn_blocking(move || -> Result<Value, String> {
        let value = match action {
            Action::StartCalibration { ids } => {
                serde_json::to_value(lab.start_calibration(&data_dir, ids)?)
            }
            Action::Capture { floor, validation } => {
                serde_json::to_value(lab.capture(floor, validation)?)
            }
            Action::Solve { square_m } => serde_json::to_value(lab.solve(square_m)?),
            Action::StartTiming { ids } => {
                lab.start_timing(ids)?;
                Ok(Value::Null)
            }
            Action::FinishTiming => serde_json::to_value(lab.finish_timing()?),
            Action::PayloadRates => serde_json::to_value(lab.payload_rates()?),
            Action::Apply => unreachable!(),
        };
        value.map_err(|e| e.to_string())
    })
    .await;
    match result {
        Ok(Ok(value)) => Json(ApiResponse::ok(value)).into_response(),
        Ok(Err(error)) => failure(ApiErrorCode::Conflict, &error),
        Err(error) => {
            tracing::error!(%error, "Camera lab task failed");
            failure(ApiErrorCode::Unavailable, "Camera lab task failed.")
        }
    }
}
