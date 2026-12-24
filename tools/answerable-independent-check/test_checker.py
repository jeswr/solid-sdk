# AUTHORED-BY Claude Opus 5.6
"""One changed byte, one wrong key or one wrong name must each be refused. Run: python3 -m unittest"""

import json
import unittest
from datetime import datetime, timedelta, timezone

import checker
import reader
import world
from jcs import canonical_bytes

NOW = datetime(2026, 11, 13, 9, tzinfo=timezone.utc)
SIGNED = {"https://w3id.org/jeswr/awp#config/signed-ed25519/0.1"}


def received(kind):
    trace = json.loads((world.PACKAGE / "traces/mortgage-main--baseline.json").read_text())
    for event in trace["events"]:
        if event["kind"] == "message-in" and event["agent"] == "lender":
            document = json.loads(event["packet"]["jsonld"])
            if document["kind"] == kind:
                return document
    raise AssertionError(kind)


class Integrity(unittest.TestCase):
    def setUp(self):
        self.known = world.World(world.load("mortgage-main", "baseline"))
        self.document = received("propose")

    def check(self, document, now=NOW, keys=None, actor=None, receiver=None):
        receiver = receiver or checker.Receiver(actor or self.known.actor("north-agent"), "north-agent",
                                                self.known.agent_keys("north-agent") if keys is None else keys, "jws", SIGNED)
        return receiver.integrity(json.dumps(document), now)[:2]

    def test_a_good_message_is_intact(self):
        self.assertEqual(self.check(self.document), ("pass", "intact"))

    def test_any_changed_field_breaks_the_signature(self):
        for name in ("id", "kind", "conversation", "createdAt", "expiresAt"):
            with self.subTest(name):
                changed = {**self.document, name: self.document[name] + "x"}
                self.assertEqual(self.check(changed), ("fail", "bad-signature"))

    def test_a_key_nobody_pinned_is_unknown(self):
        self.assertEqual(self.check(self.document, keys={}), ("fail", "unknown-key"))

    def test_a_message_for_someone_else(self):
        self.assertEqual(self.check(self.document, actor="https://other.example/#agent"), ("fail", "wrong-audience"))

    def test_time_window(self):
        self.assertEqual(self.check(self.document, now=NOW + timedelta(days=9)), ("fail", "expired"))
        self.assertEqual(self.check(self.document, now=NOW - timedelta(days=9)), ("fail", "not-yet-valid"))

    def test_a_retry_gets_no_second_verdict(self):
        receiver = checker.Receiver(self.known.actor("north-agent"), "north-agent", self.known.agent_keys("north-agent"), "jws", SIGNED)
        self.check(self.document, receiver=receiver)
        self.assertEqual(self.check(self.document, receiver=receiver), ("retry", None))

    def test_no_proof(self):
        self.assertEqual(self.check({k: v for k, v in self.document.items() if k != "proof"}), ("fail", "unsigned-not-allowed"))

    def test_an_undefined_name_is_an_error(self):
        self.assertEqual(self.check({**self.document, "surprise": 1}), ("fail", "malformed"))


class Reading(unittest.TestCase):
    def test_repeated_keys_and_foreign_contexts(self):
        with self.assertRaises(reader.ReadingError):
            reader.parse('{"a": 1, "a": 2}')
        with self.assertRaises(reader.ReadingError):
            reader.check_contexts({"@context": "https://evil.example/context"})

    def test_canonical_json(self):
        self.assertEqual(canonical_bytes({"b": 1.0, "a": "é\n"}), '{"a":"é\\n","b":1}'.encode())


class Representation(unittest.TestCase):
    def test_a_statement_for_another_operation_or_time(self):
        known = world.World(world.load("mortgage-main", "baseline"))
        message = checker.Message(received("propose"))
        jws = next(j for role, _, j, _ in message.statements() if role == "representation")
        keys = known.principal_keys()
        self.assertEqual(checker.check_representation(jws, keys, message, NOW)[0], "authority-valid")
        self.assertEqual(checker.check_representation(jws, keys, message, NOW + timedelta(days=900))[0], "representation-expired")
        self.assertEqual(checker.check_representation(jws, {}, message, NOW)[0], "representation-invalid")
        other = checker.Message({**message.document, "operation": "urn:op:something-else"})
        self.assertEqual(checker.check_representation(jws, keys, other, NOW)[0], "representation-out-of-scope")


if __name__ == "__main__":
    unittest.main()
