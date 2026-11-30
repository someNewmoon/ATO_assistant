"""Export quote offsets and fixed voice slots from the reviewed dialogue archive."""
import hashlib
import json
from pathlib import Path
import sys
from zipfile import ZipFile


VOICE_SLOTS = {
    "role:c1:c1-5-8:25e6c4b099e042": 1,  # Woman in the cave
    "person:86ccfe3d3e2e55": 2,         # Pirithous
    "player:party": 3,
}


def slot_for(speaker_id):
    if speaker_id in VOICE_SLOTS:
        return VOICE_SLOTS[speaker_id]
    return hashlib.sha256(speaker_id.encode()).digest()[0] % 3 + 1


def export_roles(archive, output):
    output.mkdir(parents=True, exist_ok=True)
    for number in range(1, 6):
        cycle = "c" + str(number)
        path, = (name for name in archive.namelist() if name.endswith(f"/{cycle}.json"))
        entries = {}
        for entry in json.loads(archive.read(path))["entries"]:
            spans = [
                [quote["start"], quote["end"], slot_for(quote["speaker"]["id"])]
                for quote in entry["quotes"]
                if quote["playback"] == "speaker" and quote.get("speaker", {}).get("id")
            ]
            if spans:
                result = {"hash": entry["textHash"], "spans": spans}
                if entry["key"] == "c1-5-8":
                    assert [span[2] for span in spans if 463 <= span[0] < 891] == [1, 2, 3, 2, 3, 2, 2, 2]
                    result["excerpt"] = [376, 891]
                entries[entry["key"]] = result
        (output / f"roles-{cycle}.json").write_text(json.dumps(entries, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    with ZipFile(sys.argv[1]) as source:
        export_roles(source, Path(sys.argv[2]))
