//! A JSON-lines driver linked against the pinned, unmodified cna-game crate.
//! Read back die faces from a copy of the RNG, never substitute game events.
use cna_game::data::Data;
use cna_game::log::replay;
use cna_game::order::LoggedOrder;
use cna_game::state::{GameState, Modules};
use serde_json::{Value, json};
use std::io::{self, BufRead, Write};

fn main() {
    let data = Data::load("operation-brevity").unwrap();
    let mut game = None;
    let mut out = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        let message: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let answer = if let Some(seed) = message["seed"].as_u64() {
            let s = GameState::with_modules(&data, seed, Modules::ALL).unwrap();
            let mut rng = s.rng.clone();
            let tape: Vec<u8> = (0..1024).map(|_| rng.d6()).collect();
            let response = json!({"actor":s.to_act(), "state":s, "tape":tape});
            game = Some(s);
            response
        } else {
            let s = game.as_mut().expect("start a game before submitting an order");
            if message["replay"] == true {
                let log = s.to_log();
                let copy = replay(&data, &log).unwrap();
                assert_eq!(s.to_json().unwrap(), copy.to_json().unwrap());
                json!({"log":log, "replayed":true})
            } else {
                let order: LoggedOrder = serde_json::from_value(message).unwrap();
                let before = s.to_json().unwrap();
                let mut rng = s.rng.clone();
                let mut response = match s.apply(&data, order.player, order.order) {
                    Ok(events) => json!({"events":events}),
                    Err(e) => {
                        assert_eq!(s.to_json().unwrap(), before, "a rejected order changed the peer");
                        json!({"error":{"rule":e.case,"reason":e.reason}})
                    }
                };
                let mut dice = Vec::new();
                while rng.draws() < s.rng.draws() {
                    dice.push(rng.d6());
                }
                assert_eq!(rng, s.rng);
                response["dice"] = json!(dice);
                response["state"] = json!(s);
                response["state"].as_object_mut().unwrap().remove("log");
                response["actor"] = json!(s.to_act());
                response
            }
        };
        writeln!(out, "{answer}").unwrap();
        out.flush().unwrap();
    }
}
