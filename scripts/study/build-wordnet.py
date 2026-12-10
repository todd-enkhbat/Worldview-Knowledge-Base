"""Build the bundled lexicon from the Open English WordNet 2025 LMF XML archive."""
import argparse
import collections
import gzip
import json
import sqlite3
import unicodedata
import xml.etree.ElementTree as ET
from pathlib import Path

POS = {'n': 'noun', 'v': 'verb', 'a': 'adjective', 's': 'adjective', 'r': 'adverb'}


def key(text):
    text = unicodedata.normalize('NFC', text).translate(str.maketrans('’‘‐‑', "''--"))
    return ' '.join(text.lower().split())


def build(source, destination):
    entries, synsets = [], {}
    with gzip.open(source, 'rb') as archive:
        for _, item in ET.iterparse(archive, events=('end',)):
            if item.tag == 'LexicalEntry':
                lemma = item.find('Lemma')
                if lemma is not None and lemma.attrib['partOfSpeech'] in POS:
                    entries.append((lemma.attrib['writtenForm'], POS[lemma.attrib['partOfSpeech']],
                                    [sense.attrib['synset'] for sense in item.findall('Sense')],
                                    [form.attrib['writtenForm'] for form in item.findall('Form')]))
                item.clear()
            if item.tag == 'Synset':
                definition = item.findtext('Definition')
                if definition:
                    synsets[item.attrib['id']] = definition.strip()[:5000]
                item.clear()
    synonyms = collections.defaultdict(list)
    words = {}
    forms = set()
    for label, pos, senses, inflections in entries:
        term = key(label)
        definition = [{'pos': pos, 'meaning': synsets[sense]} for sense in senses if sense in synsets]
        if not term or not definition:
            continue
        word = words.setdefault(term, (label, [], collections.defaultdict(list)))
        for sense in senses:
            if sense in synsets:
                synonyms[sense].append(label)
                if sense not in word[2][pos]:
                    word[2][pos].append(sense)
        for item in definition:
            if item not in word[1] and len(word[1]) < 80:
                word[1].append(item)
        forms.update((key(form), term, pos) for form in inflections if key(form) != term)

    with sqlite3.connect(destination) as db:
        db.executescript("""
            CREATE TABLE entries(term TEXT UNIQUE NOT NULL, label TEXT NOT NULL,
                                 senses TEXT NOT NULL, related TEXT NOT NULL);
            CREATE TABLE forms(form TEXT, term TEXT, pos TEXT, PRIMARY KEY(form,term,pos));
            CREATE VIRTUAL TABLE search USING fts5(term, content='entries', tokenize='trigram');
        """)
        for term, (label, senses, ids) in sorted(words.items()):
            related = {pos: list(dict.fromkeys(name for sense in group[:3]
                                             for name in synonyms[sense] if key(name) != term))[:8]
                       for pos, group in ids.items()}
            db.execute('INSERT INTO entries VALUES(?,?,?,?)',
                       (term, label, json.dumps(senses, ensure_ascii=False, separators=(',', ':')),
                        json.dumps(related, ensure_ascii=False, separators=(',', ':'))))
        db.executemany('INSERT INTO forms VALUES(?,?,?)', sorted(forms))
        db.execute("INSERT INTO search(search) VALUES ('rebuild')")
        print(f'{len(words):,} headwords and phrases, {len(forms):,} inflection mappings')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    if args.destination.exists():
        parser.error('Choose a new destination for the generated database.')
    build(args.source, args.destination)
