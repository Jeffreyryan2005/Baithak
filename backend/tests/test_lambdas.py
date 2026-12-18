import json
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

# Mock boto3 before importing handlers so tests run cleanly without AWS credentials
sys.modules.setdefault("boto3", MagicMock())

from lambdas import handlers
from solver import build_mehta_kapoor_wedding
from solver.nlp_parser import parse_whatsapp_note


class LambdaHandlerTests(unittest.TestCase):
    def test_state_and_comfort_handlers(self):
        resp = handlers.state_handler({}, None)
        self.assertEqual(resp["statusCode"], 200)
        body = json.loads(resp["body"])
        self.assertEqual(len(body["guests"]), 388)
        self.assertEqual(body["metrics"]["hard_conflicts"], 0)

        c_resp = handlers.comfort_handler({"body": json.dumps({"venue": body["venue"]})}, None)
        self.assertEqual(c_resp["statusCode"], 200)
        c_body = json.loads(c_resp["body"])
        self.assertEqual(len(c_body["table_comfort"]), len(body["venue"]["tables"]))

    def test_step_functions_worker_and_reducer(self):
        venue, guests, constraints = build_mehta_kapoor_wedding(guest_count=388)
        state = json.loads(handlers.state_handler({}, None)["body"])

        workers = []
        for seed in (7, 13):
            w = handlers.sfn_worker_handler(
                {
                    "venue": state["venue"],
                    "guests": state["guests"],
                    "exclusions": state["exclusions"],
                    "baseline_assignments": None,
                    "seed": seed,
                    "iterations": 4000,
                },
                None,
            )
            workers.append(w)

        reduced = handlers.sfn_reduce_and_save_handler(
            {
                "venue": state["venue"],
                "guests": state["guests"],
                "exclusions": state["exclusions"],
                "worker_results": workers,
            },
            None,
        )
        self.assertEqual(reduced["execution_mode"], "aws-step-functions-6x")
        self.assertEqual(reduced["metrics"]["seated_guests"], 388)
        self.assertEqual(len(reduced["worker_runs"]), 2)
        self.assertTrue(reduced["cloudwatch_logged"])

    def test_hinglish_whatsapp_note_parser(self):
        _, guests, _ = build_mehta_kapoor_wedding(guest_count=388)
        parsed = parse_whatsapp_note(
            "Keep Brijmohan Chacha and Mahesh Mama apart. Add Mousaji Harbanslal (72, heater, wheelchair).",
            guests,
        )
        self.assertEqual(len(parsed["exclusions"]), 1)
        self.assertEqual(len(parsed["new_guests"]), 1)
        self.assertTrue(parsed["new_guests"][0]["wheelchair"])
        self.assertTrue(parsed["new_guests"][0]["needs_warmth"])


if __name__ == "__main__":
    unittest.main()
