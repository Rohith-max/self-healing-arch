import unittest

from decision import parse_action


class ParseActionTests(unittest.TestCase):
    def test_parses_a_supported_action_line(self):
        response = "ACTION: SCALE_DEPLOYMENT\n\nREASON: High CPU"
        self.assertEqual(parse_action(response), "SCALE_DEPLOYMENT")

    def test_rejects_missing_unknown_or_multiple_actions(self):
        for response in (
            "The deployment should scale.",
            "ACTION: SCALE",
            "ACTION: DO_NOTHING\nACTION: RESTART_DEPLOYMENT",
        ):
            with self.subTest(response=response):
                with self.assertRaises(ValueError):
                    parse_action(response)


if __name__ == "__main__":
    unittest.main()
