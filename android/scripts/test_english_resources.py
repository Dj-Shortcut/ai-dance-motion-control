"""English must not silently fall back to RIG's default Dutch Android text."""
from pathlib import Path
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
