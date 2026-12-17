// Semantic search in the browser, with the model `hotrepos search` uses (minishlab/potion-base-8M, a model2vec
// static model): BERT uncased WordPiece tokens -> mean of their embedding rows -> unit length. `hotrepos export`
// writes the token table (int8 + a float32 scale per row) to model/. Plain ES module, also imported by Node tests.

const CJK = [[0x4e00, 0x9fff], [0x3400, 0x4dbf], [0x20000, 0x2a6df], [0x2a700, 0x2b73f], [0x2b740, 0x2b81f],
  [0x2b820, 0x2ceaf], [0xf900, 0xfaff], [0x2f800, 0x2fa1f]];
const isCJK = (cp) => CJK.some(([lo, hi]) => cp >= lo && cp <= hi);
const isWhitespace = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || /\p{Zs}/u.test(ch);
const isControl = (ch) => ch !== '\t' && ch !== '\n' && ch !== '\r' && /[\p{Cc}\p{Cf}]/u.test(ch);
const isPunctuation = (ch) => /[!-/:-@[-`{-~]/.test(ch) || /\p{P}/u.test(ch);

// BertNormalizer (clean text, space out CJK characters, strip accents, lowercase) + BertPreTokenizer (split on
// whitespace and around every punctuation character).
export function basicTokenize(text) {
  let clean = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === 0 || cp === 0xfffd || isControl(ch)) continue;
    clean += isWhitespace(ch) ? ' ' : isCJK(cp) ? ` ${ch} ` : ch;
  }
  clean = clean.normalize('NFD').replace(/\p{Mn}/gu, '').toLowerCase();
  const words = [];
  for (const chunk of clean.split(' ')) {
    let word = '';
    for (const ch of chunk) {
      if (isPunctuation(ch)) {
        if (word) words.push(word);
        words.push(ch);
        word = '';
      } else {
        word += ch;
      }
    }
    if (word) words.push(word);
  }
  return words;
}

// Greedy longest-match WordPiece; a word with no full split is a single unknown token (null).
export function wordpiece(word, vocab, maxChars = 100) {
  const chars = [...word];
  if (chars.length > maxChars) return [null];
  const ids = [];
  for (let start = 0; start < chars.length;) {
    let end = chars.length;
    let id;
    while (start < end) {
      const piece = (start > 0 ? '##' : '') + chars.slice(start, end).join('');
      id = vocab.get(piece);
      if (id !== undefined) break;
      end--;
    }
    if (start === end) return [null];
    ids.push(id);
    start = end;
  }
  return ids;
}

export class Model {
  constructor(tokens, table, scales, meta) {
    this.vocab = new Map(tokens.map((t, i) => [t, i]));
    this.table = table;   // Int8Array, vocab_size * dim
    this.scales = scales; // Float32Array, one per token
    this.dim = meta.dim;
    this.maxTokens = meta.max_tokens || 512;
  }

  static fromBuffers(vocabText, embeddings, scales, meta) {
    return new Model(vocabText.split('\n'), new Int8Array(embeddings), new Float32Array(scales), meta);
  }

  static async load(base = 'model/') {
    const get = async (name) => {
      const res = await fetch(base + name);
      if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
      return res;
    };
    const [vocab, emb, scales, meta] = await Promise.all(
      ['vocab.txt', 'embeddings.i8', 'scales.f32', 'meta.json'].map(get));
    return Model.fromBuffers(await vocab.text(), await emb.arrayBuffer(), await scales.arrayBuffer(), await meta.json());
  }

  tokenize(text) {
    const ids = [];
    for (const word of basicTokenize(text)) {
      for (const id of wordpiece(word, this.vocab)) if (id !== null) ids.push(id);
    }
    return ids.slice(0, this.maxTokens);
  }

  // Unit-length mean of the tokens' rows; all zeros when no token is known.
  embed(text) {
    const out = new Float32Array(this.dim);
    const ids = this.tokenize(text);
    for (const id of ids) {
      const s = this.scales[id];
      const row = id * this.dim;
      for (let d = 0; d < this.dim; d++) out[d] += this.table[row + d] * s;
    }
    let norm = 0;
    for (let d = 0; d < this.dim; d++) norm += out[d] * out[d];
    norm = Math.sqrt(norm);
    if (norm > 0) for (let d = 0; d < this.dim; d++) out[d] /= norm;
    return out;
  }
}

// Cosine similarity of `query` (unit length) with every stored repo vector (int8 rows times their scale).
export function similarities(query, rows, scales, dim) {
  const count = scales.length;
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let dot = 0;
    const row = i * dim;
    for (let d = 0; d < dim; d++) dot += rows[row + d] * query[d];
    out[i] = dot * scales[i];
  }
  return out;
}

export function decodeBase64(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}
