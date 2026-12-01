"""English must not silently fall back to RIG's default Dutch Android text."""
from pathlib import Path
import re
import unittest
import xml.etree.ElementTree as ET


RES = Path(__file__).resolve().parents[1] / "app/src/main/res"


def interface_entries(folder):
    return {
        (element.tag, element.attrib["name"])
        for file in (RES / folder).glob("*.xml")
        for element in ET.parse(file).getroot()
        if element.tag in {"string", "plurals", "string-array"}
        and element.get("translatable") != "false"
    }


class EnglishResourcesTest(unittest.TestCase):
    def test_every_translatable_default_has_an_english_resource(self):
        default_entries = interface_entries("values")
        self.assertIn(("string", "rig_language"), default_entries)
        missing = default_entries - interface_entries("values-en")
        self.assertFalse(missing, f"Android will show default Dutch in English: {sorted(missing)}")

    def test_editor_labels_do_not_skip_language_selection(self):
        editor = RES.parent / "java/dev/andyarijs/rig/RigApp.kt"
        # Directly quoted text in these Compose controls bypasses the language picker.
        # Symbols, numeric counters, dynamic values and the RIG brand are language-neutral.
        literal = re.compile(r'\b(?:Text|PageTitle|ChoiceCard)\s*\(\s*(?:text\s*=\s*)?"([^"\n]+)"')
        inline = [
            match.group(1)
            for match in literal.finditer(editor.read_text(encoding="utf-8"))
            if match.group(1)[0].isalpha() and match.group(1) != "RIG."
        ]
        self.assertEqual([], inline, "Use the selected-language resource for visible editor text")
