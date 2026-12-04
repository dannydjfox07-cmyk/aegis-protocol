#!/usr/bin/env python3
"""Copy confirmed Foundry broadcast metadata into deployments/testnet.json.

This helper never signs or broadcasts. It only reads broadcast/run-latest.json
files written by Foundry after an actual --broadcast run.
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "deployments" / "testnet.json"

SPECS = {
    "controller": {
        "script": "DeployDemoPositionController.s.sol",
        "chain_id": 84532,
        "contract": "DemoPositionController",
    },
    "guard": {
        "script": "DeployReactiveGuard.s.sol",
        "chain_id": 5318007,
        "contract": "ReactiveGuard",
    },
    "vault": {
        "script": "DeployProtectionVault.s.sol",
        "chain_id": 1301,
        "contract": "ProtectionVault",
    },
}


def parse_chain_id(value: Any) -> int:
    if isinstance(value, str) and value.lower().startswith("0x"):
        return int(value, 16)
    return int(value)


def read_artifact(script_name: str, chain_id: int) -> dict[str, Any]:
    path = ROOT / "broadcast" / script_name / str(chain_id) / "run-latest.json"
    if not path.is_file():
        raise FileNotFoundError(f"Missing Foundry broadcast artifact: {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    artifact_chain = data.get("chain")
    if artifact_chain is not None and parse_chain_id(artifact_chain) != chain_id:
        raise ValueError(f"{path} records chain {artifact_chain}, expected {chain_id}")
    return data


def extract_deployment(data: dict[str, Any], contract_name: str) -> dict[str, Any]:
    transactions = data.get("transactions", [])
    receipts = data.get("receipts", [])
    receipts_by_hash = {
        str(row.get("transactionHash", "")).lower(): row
        for row in receipts
        if isinstance(row, dict) and row.get("transactionHash")
    }

    matches = [
        row for row in transactions
        if isinstance(row, dict)
        and row.get("contractName") == contract_name
        and str(row.get("transactionType", "")).upper() in {"CREATE", "CREATE2"}
    ]
    if len(matches) != 1:
        raise ValueError(f"Expected one CREATE for {contract_name}; found {len(matches)}")

    tx = matches[0]
    tx_hash = tx.get("hash")
    receipt = receipts_by_hash.get(str(tx_hash or "").lower(), {})
    address = tx.get("contractAddress") or receipt.get("contractAddress")
    if not address or not tx_hash:
        raise ValueError(f"Foundry artifact is missing address or transaction hash for {contract_name}")

    return {
        "chainId": parse_chain_id(data.get("chain", tx.get("transaction", {}).get("chainId"))),
        "address": address,
        "constructorArguments": tx.get("arguments"),
        "deploymentTransactionHash": tx_hash,
    }


def extract_configuration(data: dict[str, Any]) -> dict[str, Any]:
    candidates = [
        row for row in data.get("transactions", [])
        if isinstance(row, dict)
        and row.get("function")
        and str(row["function"]).startswith("configureProtectionVault(")
    ]
    if len(candidates) != 1:
        raise ValueError(f"Expected one configureProtectionVault call; found {len(candidates)}")
    tx = candidates[0]
    if not tx.get("hash"):
        raise ValueError("Configuration transaction has no transaction hash")
    guard_address = tx.get("transaction", {}).get("to")
    if not guard_address:
        raise ValueError("Configuration transaction has no guard address")
    return {
        "chainId": parse_chain_id(data.get("chain", 5318007)),
        "guardAddress": guard_address,
        "arguments": tx.get("arguments"),
        "transactionHash": tx["hash"],
    }


def load_manifest() -> dict[str, Any]:
    if not MANIFEST.exists():
        return {
            "schemaVersion": 1,
            "route": {
                "originChainId": 84532,
                "reactiveChainId": 5318007,
                "destinationChainId": 1301,
            },
            "deployments": {
                "DemoPositionController": None,
                "ReactiveGuard": None,
                "ProtectionVault": None,
            },
            "deploymentHistory": {},
            "configuration": None,
            "configurationHistory": [],
        }
    return json.loads(MANIFEST.read_text(encoding="utf-8"))


def _same_record(left: dict[str, Any] | None, right: dict[str, Any]) -> bool:
    return bool(left) and left.get("deploymentTransactionHash", left.get("transactionHash")) == right.get(
        "deploymentTransactionHash", right.get("transactionHash")
    )


def _store_latest_with_history(
    current: dict[str, Any] | None,
    incoming: dict[str, Any],
    history: list[dict[str, Any]],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    if current and not _same_record(current, incoming):
        if not any(_same_record(previous, current) for previous in history):
            history.append(current)
    return incoming, history


def update_manifest(kind: str) -> Path:
    data = load_manifest()
    now = datetime.now(timezone.utc).isoformat()
    if kind in SPECS:
        spec = SPECS[kind]
        artifact = read_artifact(spec["script"], spec["chain_id"])
        incoming = extract_deployment(artifact, spec["contract"])
        if incoming["chainId"] != spec["chain_id"]:
            raise ValueError(
                f"Deployment artifact chain {incoming['chainId']} does not match expected {spec['chain_id']}"
            )
        contract = spec["contract"]
        deployments = data.setdefault("deployments", {})
        histories = data.setdefault("deploymentHistory", {})
        latest, histories[contract] = _store_latest_with_history(
            deployments.get(contract), incoming, histories.setdefault(contract, [])
        )
        deployments[contract] = latest
    elif kind == "configure":
        artifact = read_artifact("ConfigureReactiveGuard.s.sol", 5318007)
        incoming = extract_configuration(artifact)
        if incoming["chainId"] != 5318007:
            raise ValueError(f"Configuration artifact chain {incoming['chainId']} does not match expected 5318007")
        latest, data["configurationHistory"] = _store_latest_with_history(
            data.get("configuration"), incoming, data.setdefault("configurationHistory", [])
        )
        data["configuration"] = latest
    else:
        raise ValueError(f"Unknown kind: {kind}")

    data["lastUpdatedUtc"] = now
    MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST.write_text(json.dumps(data, indent=2) + chr(10), encoding="utf-8")
    return MANIFEST


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kind", choices=[*SPECS, "configure"], required=True)
    args = parser.parse_args()
    try:
        print(update_manifest(args.kind))
    except (FileNotFoundError, ValueError, json.JSONDecodeError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
