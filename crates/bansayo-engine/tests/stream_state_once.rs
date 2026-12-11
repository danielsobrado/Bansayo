//! A client on both `frame` and `state` receives each state rev once, whichever path wakes first.
use bansayo_contracts::ServerMessage;
use bansayo_engine::{config, start};
use futures_util::StreamExt;
use std::io::{Read, Write};
use std::net::SocketAddr;
use std::time::{Duration, Instant};

async fn put_simulation(addr: SocketAddr, body: &'static str) -> u16 {
    tokio::task::spawn_blocking(move || {
        let mut socket = std::net::TcpStream::connect(addr).unwrap();
        socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(socket, "PUT /api/v1/simulation HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
        let mut response = String::new();
        socket.read_to_string(&mut response).unwrap();
        response.split_whitespace().nth(1).unwrap().parse().unwrap()
    })
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn each_state_rev_is_sent_once() {
    let dir = tempfile::tempdir().unwrap();
    let yaml = format!(
        r#"schema_version: 1
engine: {{ data_dir: {:?}, publish_rate_hz: 60 }}
api: {{ bind: "127.0.0.1:0" }}
sources:
  - id: sim
    kind: simulated
    seed: 42
    motion: reference_pose
    trackers:
      - {{ id: T1, rate_hz: 100 }}
"#,
        dir.path().display().to_string()
    );
    let engine = start(config::parse(&yaml).unwrap()).await.unwrap();
    let addr = engine.bound_addr();
    let (mut ws, _) =
        tokio_tungstenite::connect_async(format!("ws://{addr}/api/v1/stream?topics=frame,state"))
            .await
            .unwrap();
    // Each simulation change publishes a new state.
    let toggles = tokio::spawn(async move {
        for i in 0..10 {
            let body = if i % 2 == 0 {
                r#"{"paused":true}"#
            } else {
                r#"{"paused":false}"#
            };
            assert_eq!(put_simulation(addr, body).await, 200);
            tokio::time::sleep(Duration::from_millis(80)).await;
        }
    });
    let mut revs = vec![];
    let until = Instant::now() + Duration::from_millis(1500);
    while let Ok(Some(Ok(message))) =
        tokio::time::timeout(until.saturating_duration_since(Instant::now()), ws.next()).await
    {
        let Ok(text) = message.to_text() else {
            continue;
        };
        if let Ok(ServerMessage::State { state }) = serde_json::from_str(text) {
            revs.push(state.rev);
        }
    }
    toggles.await.unwrap();
    assert!(revs.len() >= 5, "too few state messages: {revs:?}");
    assert!(
        revs.windows(2).all(|w| w[0] < w[1]),
        "repeated or reordered state revs: {revs:?}"
    );
}
