"""Build the pinned Voltura Ord lexicon from the original SALDO morphology XML."""
import argparse
import hashlib
from itertools import groupby
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from xml.parsers.expat import ParserCreate


ROOT = Path(__file__).resolve().parents[1]
SOURCE_SHA256 = "8e484c61722e6ac1b40812aa09d9bea56852c178a95754d7406e752943ea05b2"
LEXICON_SHA256 = "ce8d39c9edab6901732baf6068716f9a244ae73cd5e89b49e1300cb63b846747"
ALLOWED = {"ab", "al", "av", "in", "kn", "nl", "nn", "pn", "pp", "sn", "vb"}
WORD = re.compile(r"[a-zåäö]{2,15}")
COMPOUND = re.compile(r"(?:^|\s)(?:c|ci|cm|sms|compound)(?:\s|$)")


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def read_forms(source):
    digest = hashlib.sha256()
    words = set()
    entries = 0
    # SALDO puts the lemma before its word forms. Consume attributes as they
    # arrive so no XML subtrees (or empty entry shells) accumulate in memory.
    part = None
    include = False
    word = msd = ""

    def start(tag, attrs):
        nonlocal part, include, word, msd
        if tag == "LexicalEntry":
            include = False
        elif tag == "FormRepresentation" or tag == "WordForm":
            part = tag
            word = msd = ""
        elif tag == "feat":
            key = attrs.get("att")
            value = attrs.get("val", "")
            if part == "FormRepresentation" and key == "partOfSpeech":
                include |= value in ALLOWED
            elif part == "WordForm" and include:
                if key == "writtenForm":
                    word = value
                elif key == "msd":
                    msd = value

    def end(tag):
        nonlocal part, entries
        if tag == "WordForm" and include and WORD.fullmatch(word) and not COMPOUND.search(msd):
            words.add(word.upper())
        elif tag == "LexicalEntry" and include:
            entries += 1
        if tag == part:
            part = None

    parser = ParserCreate()
    parser.StartElementHandler = start
    parser.EndElementHandler = end
    with source.open("rb") as stream:
        while chunk := stream.read(256 * 1024):
            digest.update(chunk)
            parser.Parse(chunk, False)
    parser.Parse(b"", True)
    if digest.hexdigest() != SOURCE_SHA256:
        raise ValueError("Wrong source checksum for SALDO 2017-09-19")
    return sorted(words), entries


def write_lexicon(words, path):
    # Hash the canonical JSON word array from v1, independently of storage format.
    digest = hashlib.sha256(b"[")
    first = True
    with path.open("w", encoding="utf-8", newline="\n") as output:
        output.write("{")
        for prefix, group in groupby(words, key=lambda word: word[:2]):
            bucket = list(group)
            if not first:
                digest.update(b",")
                output.write(",")
            first = False
            digest.update(encode(bucket)[1:-1].encode("utf-8"))
            suffixes = "\n" + "\n".join(word[2:] for word in bucket) + "\n"
            output.write(encode(prefix) + ":" + encode(suffixes))
        output.write("}")
    digest.update(b"]")
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, nargs="?", default=ROOT / "work/saldom.xml")
    parser.add_argument("--out", type=Path, default=ROOT / "data")
    args = parser.parse_args()
    words, entries = read_forms(args.source)
    args.out.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.out) as temp:
        staging = Path(temp)
        digest = write_lexicon(words, staging / "words.json")
        if digest != LEXICON_SHA256:
            raise ValueError("Imported words differ from those used by existing matches")
        metadata = {
            "version": "saldom-2017-09-19-v1-" + digest[:12],
            "words": len(words),
            "entries": entries,
            "source": "https://svn.spraakbanken.gu.se/sb-arkiv/pub/lmf/saldom/saldom.xml",
            "sourceSha256": SOURCE_SHA256,
            "sha256": digest,
            "license": "CC-BY-4.0",
            "attribution": "Språkbanken (2017). SALDOs morfologi. Göteborgs universitet. https://doi.org/10.23695/agcm-ny22",
            "changes": "Fullständiga gemena ordformer, 2–15 bokstäver A–Z/ÅÄÖ. Egennamn, förkortningar, flerordsuttryck och sammansättningsled uteslutna. Konverterade till versaler och deduplicerade.",
        }
        (staging / "dictionary.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
        for name in ("words.json", "dictionary.json"):
            (staging / name).replace(args.out / name)
    print(json.dumps(metadata, ensure_ascii=False))


if __name__ == "__main__":
    main()
