"""Offline tests of the shared source's deterministic oracle and TS boundary."""

from copy import deepcopy
from hashlib import sha256
import unittest

from canonical import ValidationError, dumps_lossless, loads_lossless
from check_ts import SEED_COUNTS, compare_ts, decode_results, oracle_coverage
from comparer import compare_match_results
from generator import generate_batch, generate_case


class GeneratorTests(unittest.TestCase):
    def test_seed_mapping_and_field_coverage(self):
        # Preserve the approved seed/index mapping, including original exclusions.
        pinned = (
            (105, 269, 12, "5cdd3134a062381fa54fb7cf29825a8605e188f97ed4fb4c4799247d8d1ec26a"),
            (46, 121, 1, "67e344f8cffb6a9e731581d049a1d930c53d2e86189a96d8b5cf400b47712fd1"),
            (89, 229, 9, "3084ab86addc70698f647bb2340ba4dc22c288c05d596e15ac61f4b89a6ce5ec"),
            (97, 231, 7, "9d4a3ee59fc2fc3c3adce433c28330e34c2763cb924d93370689adf580a84be2"),
        )
        for (seed, count), (matches, fields, exclusions, digest) in zip(SEED_COUNTS, pinned, strict=True):
            with self.subTest(seed=seed):
                batch = generate_batch(seed, 0, count)
                raw = dumps_lossless(batch, sort_keys=True).encode("utf-8")
                self.assertEqual(sha256(raw).hexdigest(), digest)
                self.assertEqual(dumps_lossless(generate_case(seed, count - 1)),
                                 dumps_lossless(batch[-1]))
                actual_matches, actual_fields, omitted = oracle_coverage(batch)
                self.assertEqual((actual_matches, actual_fields, sum(omitted.values())),
                                 (matches, fields, exclusions))

    def test_missing_oracle_or_field_fails_coverage(self):
        case = generate_case("bind-t216-v1", 177)
        self.assertIs(case["oracle_expect_match"], True)
        changed = deepcopy(case)
        del changed["constructed_oracle"]
        with self.assertRaisesRegex(ValidationError, "missing constructed-value oracle"):
            oracle_coverage([changed])
        changed = deepcopy(case)
        del changed["constructed_oracle"]["fields"]["as_int"]
        with self.assertRaisesRegex(ValidationError, "does not account for every field"):
            oracle_coverage([changed])

    def test_constructed_int64_is_not_rounded_or_silently_excluded(self):
        case = generate_case("bind-t216-v1", 177)
        oracle = case["constructed_oracle"]
        self.assertEqual(oracle["fields"]["as_int"]["value"], "9007199254740993")
        self.assertEqual(oracle["fields"]["cast_int"]["value"], "9007199254740993")
        self.assertEqual(oracle["excluded"], {"as_json": "structured JSON number precision (#45)"})
        # Unit-only comparator controls; the CI driver runs separate controls
        # with an independently obtained compiled-CLI result.
        wrong = {"matched": True, "fields": {
            **deepcopy(oracle["fields"]),
            "as_json": {"status": "ok", "type": "json", "value": 9007199254740993},
        }}
        wrong["fields"]["as_int"]["value"] = "9007199254740992"
        comparison = compare_ts(case, wrong)
        self.assertFalse(comparison["passed"])
        self.assertTrue(any("int64 mismatch" in diff for diff in comparison["diffs"]))


class CanonicalComparisonTests(unittest.TestCase):
    def test_lossless_typed_golden_values(self):
        for expected, wrong, diagnostic in (
            ('{"status":"ok","type":"int","value":"9007199254740993"}',
             '{"status":"ok","type":"int","value":"9007199254740992"}', "int64 mismatch"),
            ('{"status":"ok","type":"float","value":"8000000000000000"}',
             '{"status":"ok","type":"float","value":"0000000000000000"}', "IEEE binary64 mismatch"),
            ('{"status":"ok","type":"timestamp","value":9007199254740993}',
             '{"status":"ok","type":"timestamp","value":9007199254740992}', "timestamp ms mismatch"),
            ('{"status":"ok","type":"json","value":{"n":1.0000000000000001}}',
             '{"status":"ok","type":"json","value":{"n":1}}', "numeric mismatch"),
            ('{"status":"ok","type":"string","value":"é"}',
             '{"status":"ok","type":"string","value":"é"}', "UTF-8 mismatch"),
            ('{"status":"parse_error","code":"cast_failed"}',
             '{"status":"parse_error","code":"type_mismatch"}', "parse_error code mismatch"),
        ):
            with self.subTest(diagnostic=diagnostic):
                a = {"matched": True, "fields": {"x": loads_lossless(expected)}}
                b = {"matched": True, "fields": {"x": loads_lossless(wrong)}}
                diffs, _ = compare_match_results("expected", a, "actual", b,
                                                 strict_error_codes=True)
                self.assertTrue(any(diagnostic in diff for diff in diffs))

    def test_diagnostic_mode_is_preserved(self):
        a = {"matched": True, "fields": {"x": {"status": "parse_error", "code": "cast_failed"}}}
        b = {"matched": True, "fields": {"x": {"status": "parse_error", "code": "type_mismatch"}}}
        diffs, notes = compare_match_results("a", a, "b", b)
        self.assertEqual(diffs, [])
        self.assertEqual(len(notes), 1)
        diffs, notes = compare_match_results("a", a, "b", b, strict_error_codes=True)
        self.assertEqual(diffs, notes)


class TsBoundaryTests(unittest.TestCase):
    def test_strict_transport_and_type_rejection(self):
        cases = [{"id": "a"}, {"id": "b"}]
        valid = '[{"id":"a","matched":false},{"id":"b","matched":false}]'
        self.assertEqual(decode_results(valid, cases), [{"matched": False}, {"matched": False}])
        for raw in (
            '{}', '[]',
            '[{"id":"b","matched":false},{"id":"a","matched":false}]',
            '[{"id":"a","matched":false},{"id":"a","matched":false}]',
            '[{"id":"a","matched":false,"matched":false},{"id":"b","matched":false}]',
            '[{"id":"a","matched":false,"fields":{}},{"id":"b","matched":false}]',
            '[{"id":"a","matched":true,"fields":{"x":{"status":"ok","type":"int","value":42}}},'
            '{"id":"b","matched":false}]',
            '[{"id":"a","matched":true,"fields":{"x":{"status":"ok","type":"json","value":NaN}}},'
            '{"id":"b","matched":false}]',
        ):
            with self.subTest(raw=raw), self.assertRaises(ValidationError):
                decode_results(raw, cases)


if __name__ == "__main__":
    unittest.main()
