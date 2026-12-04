import unittest
import json
import tempfile
from pathlib import Path
from unittest.mock import patch

import sync_deployments
from sync_deployments import extract_configuration, extract_deployment, parse_chain_id


class ManifestExtractorTests(unittest.TestCase):
    def test_extracts_only_deployment_metadata(self):
        tx_hash = "0x" + "11" * 32
        result = extract_deployment(
            {
                "chain": 84532,
                "transactions": [
                    {
                        "transactionType": "CREATE",
                        "contractName": "DemoPositionController",
                        "contractAddress": "0x" + "22" * 20,
                        "hash": tx_hash,
                        "arguments": [12000],
                        "transaction": {"privateKey": "must-not-be-copied"},
                    }
                ],
                "receipts": [],
            },
            "DemoPositionController",
        )
        self.assertEqual(result["chainId"], 84532)
        self.assertEqual(result["deploymentTransactionHash"], tx_hash)
        self.assertEqual(result["constructorArguments"], [12000])
        self.assertNotIn("privateKey", str(result))

    def test_rejects_ambiguous_create_records(self):
        with self.assertRaises(ValueError):
            extract_deployment({"transactions": [], "receipts": []}, "ReactiveGuard")

    def test_extracts_configuration_call_hash(self):
        tx_hash = "0x" + "33" * 32
        result = extract_configuration(
            {
                "chain": 5318007,
                "transactions": [
                    {
                        "function": "configureProtectionVault(address)",
                        "hash": tx_hash,
                        "arguments": ["0x" + "44" * 20],
                        "transaction": {"to": "0x" + "55" * 20},
                    }
                ],
            }
        )
        self.assertEqual(result["chainId"], 5318007)
        self.assertEqual(result["transactionHash"], tx_hash)
        self.assertEqual(result["guardAddress"], "0x" + "55" * 20)

    def test_parses_hex_chain_id(self):
        self.assertEqual(parse_chain_id("0x14a34"), 84532)

    def test_new_broadcast_preserves_old_record_and_sync_is_idempotent(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            manifest = root / "deployments" / "testnet.json"
            artifact_path = (
                root / "broadcast" / "DeployDemoPositionController.s.sol" / "84532" / "run-latest.json"
            )
            artifact_path.parent.mkdir(parents=True)

            def write_artifact(address: str, tx_hash: str) -> None:
                artifact_path.write_text(
                    json.dumps(
                        {
                            "chain": "0x14a34",
                            "transactions": [
                                {
                                    "transactionType": "CREATE",
                                    "contractName": "DemoPositionController",
                                    "contractAddress": address,
                                    "hash": tx_hash,
                                    "arguments": [12000],
                                }
                            ],
                            "receipts": [],
                        }
                    ),
                    encoding="utf-8",
                )

            with patch.object(sync_deployments, "ROOT", root), patch.object(
                sync_deployments, "MANIFEST", manifest
            ):
                write_artifact("0x" + "22" * 20, "0x" + "11" * 32)
                sync_deployments.update_manifest("controller")
                write_artifact("0x" + "44" * 20, "0x" + "33" * 32)
                sync_deployments.update_manifest("controller")
                sync_deployments.update_manifest("controller")

            recorded = json.loads(manifest.read_text(encoding="utf-8"))
            self.assertEqual(
                recorded["deployments"]["DemoPositionController"]["address"], "0x" + "44" * 20
            )
            history = recorded["deploymentHistory"]["DemoPositionController"]
            self.assertEqual(len(history), 1)
            self.assertEqual(history[0]["address"], "0x" + "22" * 20)


if __name__ == "__main__":
    unittest.main()
