"""site/search.js must embed text like model2vec does, so the website's search matches `hotrepos search`."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest

from hotrepos import export, search

SITE = os.path.join(os.path.dirname(__file__), '..', 'site')
SAMPLES = [
    'debloat a smart TV',
    'Run LLMs locally, fast! (GPU/CPU)',
    'Café résumé naïve façade — Ünïcödé',
    'self-hosted e-mail: IMAP+SMTP, 2FA & OAuth2.0',
    'Rust/WebAssembly game engine v0.3.1 [beta]',
    '无限N代 DeepSeek 破甲插件 for VS Code',
    'unbelievablyhyphenatedsupercalifragilisticexpialidociouswordthatgoesonandonforeverandeverwithoutendxxxxxxxxxx',
    'emoji 🔥 rocket 🚀 tabs\tand\nnewlines',
    '',
]

NODE = """
import { readFileSync } from 'node:fs';
import { Model } from %s;
const dir = process.argv[2];
const model = Model.fromBuffers(readFileSync(dir + '/vocab.txt', 'utf8'),
  new Uint8Array(readFileSync(dir + '/embeddings.i8')).buffer,
  new Uint8Array(readFileSync(dir + '/scales.f32')).buffer,
  JSON.parse(readFileSync(dir + '/meta.json', 'utf8')));
const texts = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify(texts.map((t) => ({ ids: model.tokenize(t), vector: Array.from(model.embed(t)) }))));
"""


def load_model():
    try:
        return search.load_model()
    except (search.SearchUnavailable, OSError):
        return None


@unittest.skipIf(shutil.which('node') is None, 'node not installed')
class SiteSearchParityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.model = load_model()
        if cls.model is None:
            raise unittest.SkipTest('search model unavailable (pip install -e ".[search]")')
        cls.tmp = tempfile.mkdtemp()
        export.export_model(cls.model, cls.tmp)
        script = os.path.join(cls.tmp, 'run.mjs')
        url = 'file://' + os.path.abspath(os.path.join(SITE, 'search.js'))
        with open(script, 'w') as f:
            f.write(NODE % json.dumps(url))
        out = subprocess.run(['node', script, cls.tmp], input=json.dumps(SAMPLES), capture_output=True, text=True,
                             check=True)
        cls.js = json.loads(out.stdout)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_token_ids_match_the_python_tokenizer(self):
        unk = self.model.tokenizer.token_to_id('[UNK]')
        for text, js in zip(SAMPLES, self.js):
            want = [i for i in self.model.tokenizer.encode(text, add_special_tokens=False).ids if i != unk]
            self.assertEqual(js['ids'], want, text)

    def test_vectors_match_model2vec(self):
        import numpy as np
        for text, js in zip(SAMPLES, self.js):
            want = self.model.encode([text])[0]
            got = np.array(js['vector'])
            if not np.any(want):
                self.assertFalse(np.any(got), text)
                continue
            cosine = float(got @ want / (np.linalg.norm(got) * np.linalg.norm(want)))
            self.assertGreater(cosine, 0.995, text)


if __name__ == '__main__':
    unittest.main()
