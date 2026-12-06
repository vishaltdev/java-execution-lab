'use strict';
/* Java Execution Lab viewer.
 * Plays traces recorded by DebugTrace.java and draws each step as the data structures it holds. */

// ------------------------------------------------------------------ helpers
const $ = id => document.getElementById(id);
function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
        if (v == null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'style') e.style.cssText = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return e;
}
const SVG = 'http://www.w3.org/2000/svg';
function s(tag, attrs, text) {
    const e = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    return e;
}
const isRef = v => v != null && typeof v === 'object';
const LIB = /^(java|javax|jdk|sun|com\.sun)\./;
const isLibFrame = f => f.lib || LIB.test(f.method);
function shortType(t) {
    if (!t) return '?';
    let base = t.replace(/^.*\./, '');
    if (base.includes('$')) base = base.slice(base.lastIndexOf('$') + 1);
    return base;
}
function shortMethod(m) {
    const name = m.slice(m.lastIndexOf('.') + 1);
    if (name === '<init>') return 'new ' + shortType(m.slice(0, m.lastIndexOf('.')));
    if (name.startsWith('lambda$')) return 'lambda';
    return name;
}
const PALETTE = ['#2d5be3', '#c2417f', '#0b8462', '#d1610f', '#6b4fd8', '#5f7f12', '#0e7fa6', '#a1460d'];
const colorCache = new Map();
function colorFor(name) {
    if (!colorCache.has(name)) colorCache.set(name, PALETTE[colorCache.size % PALETTE.length]);
    return colorCache.get(name);
}
const INT_RE = /^-?\d+$/;
const POINTER_GUESS = ['i', 'j', 'k', 'lo', 'hi', 'mid', 'left', 'right', 'l', 'r', 'start', 'end', 'low', 'high', 'idx', 'index', 'p', 'q', 'slow', 'fast'];

// ------------------------------------------------------------------ state
const S = {
    catalog: null, lesson: null, trace: null, steps: [], outAt: [], cursor: 0, firstSeen: new Map(),
    calls: null, bps: new Set(), timer: null, speed: 1, tab: 'structures', layouts: new Map(), lines: [],
};
const GENERIC = { id: 'custom', title: 'Your program', category: null, question: 'A trace you recorded with the local runner.', viz: {}, lineNotes: {} };

// ------------------------------------------------------------------ value formatting
function prim(v) {
    if (S.lesson?.viz?.infinity && (v === '2147483647' || v === '9223372036854775807')) return '∞';
    return v;
}
function heapOf(i) { return S.steps[i]?._heap || new Map(); }

/** Short label for any value; depth controls how much of nested containers is spelled out. */
function label(v, heap, depth = 1) {
    if (!isRef(v)) return prim(String(v));
    const o = heap.get(v.ref);
    if (!o) return shortType(v.type) + '#' + v.ref;
    switch (o.kind) {
        case 'array': {
            const elem = o.type.replace(/\[\]$/, '');
            if (depth > 0 && o.length <= 6 && o.slots.length === o.length) return '[' + o.slots.map(x => label(x.value, heap, depth - 1)).join(', ') + ']';
            return shortType(elem) + '[' + o.length + ']';
        }
        case 'list': case 'heap': case 'deque':
            if (depth > 0 && o.items.length <= 6) return '[' + o.items.map(x => label(x, heap, depth - 1)).join(', ') + ']';
            return (o.impl || shortType(o.type)) + '(' + o.size + ')';
        case 'map': case 'set': case 'tree':
            return (o.impl || shortType(o.type)) + '(' + o.size + ')';
        case 'text': return '"' + o.text + '"';
        case 'string': return o.slots?.[0]?.value ?? 'String';
        default: return nodeLabel(o, heap);
    }
}
function nodeLabel(o, heap) {
    const name = shortType(o.type);
    const prims = (o.slots || []).filter(sl => !isRef(sl.value) && sl.value !== 'null');
    const plain = prims.filter(sl => sl.value !== 'true' && sl.value !== 'false');
    const key = prims.find(sl => ['val', 'value', 'key', 'data', 'name', 'id'].includes(sl.name)) || (plain.length === 1 ? plain[0] : null);
    return key ? `${name}(${prim(key.value)})` : name + '#' + o.id;
}
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// ------------------------------------------------------------------ trace preparation
function normalize(trace) {
    const steps = [], outAt = [];
    let text = '';
    for (const ev of trace.events || []) {
        if (ev.line > 0) {
            if (!Array.isArray(ev.stack) || !Array.isArray(ev.heap)) throw new Error('This file is not a Java Execution Lab trace.');
            for (const o of ev.heap) {
                if (!o.kind) o.kind = o.type === 'java.lang.String' ? 'string' : o.length >= 0 ? 'array' : 'object';
                o.slots = o.slots || [];
            }
            if (ev.depth == null) ev.depth = ev.stack.filter(f => !isLibFrame(f)).length;
            ev.statics = ev.statics || {};
            for (const o of ev.heap) if (o.impl) o.impl = o.impl.replace(/^Main\./, '');
            ev._heap = new Map(ev.heap.map(o => [o.id, o]));
            steps.push(ev);
            outAt.push(text);
        } else {
            text += ev.stdout ?? ev.stderr ?? (ev.notice ? `[${ev.notice}]\n` : '');
        }
    }
    if (trace.error) text += trace.error;
    if (steps.length) outAt[steps.length - 1] = text;
    return { steps, outAt, finalText: text };
}

function buildCalls(steps) {
    const nodes = [], open = [];
    steps.forEach((ev, i) => {
        for (const r of ev.ret || []) {
            const node = open.pop();
            if (node) { node.ret = r.value; node.end = i; }
        }
        const user = ev.stack.filter(f => !isLibFrame(f));
        while (open.length > ev.depth) { const node = open.pop(); node.end = i; }
        while (open.length < ev.depth) {
            const frame = user[ev.depth - 1 - open.length] || { method: ev.method, locals: {}, args: [] };
            const node = { id: nodes.length, method: frame.method, parent: open[open.length - 1] || null, children: [], start: i, end: null, ret: null, frame, heap: ev._heap };
            if (node.parent) node.parent.children.push(node);
            nodes.push(node);
            open.push(node);
        }
    });
    return nodes;
}
function retLabel(node) {
    const m = /#(\d+)$/.exec(node.ret || '');
    if (m) {
        const id = Number(m[1]);
        for (let i = Math.min(node.end ?? S.steps.length - 1, S.steps.length - 1); i >= 0; i--) {
            const heap = S.steps[i]._heap;
            if (heap.has(id)) return label({ ref: id, type: '' }, heap, 1);
        }
    }
    return prim(node.ret);
}
function callLabel(node) {
    const wanted = S.lesson.viz?.callArgs;
    const args = (node.frame.args || []).filter(a => !wanted || wanted.includes(a));
    const parts = args.map(a => {
        const v = node.frame.locals?.[a];
        const text = isRef(v) ? label(v, node.heap, 1) : prim(String(v));
        return text.length > 14 ? '…' : text;
    });
    return shortMethod(node.method) + '(' + parts.join(', ') + ')';
}

// ------------------------------------------------------------------ catalog and routing
async function boot() {
    bindControls();
    try {
        const res = await fetch('./lessons.json');
        S.catalog = await res.json();
    } catch {
        S.catalog = { categories: [], lessons: [] };
        setStatus('Could not load the lesson list.', true);
    }
    buildSidebar();
    try {
        const res = await fetch('./local-mode.json');
        if (res.ok && (await res.json()).enabled) $('editor').hidden = false;
    } catch {}
    window.addEventListener('hashchange', route);
    route();
}

function buildSidebar(filter = '') {
    const nav = $('lesson-list');
    nav.replaceChildren();
    const q = filter.trim().toLowerCase();
    for (const cat of S.catalog.categories) {
        const items = S.catalog.lessons.filter(l => l.category === cat.id &&
            (!q || (l.title + ' ' + l.question + ' ' + (l.practice || []).join(' ')).toLowerCase().includes(q)));
        if (!items.length) continue;
        nav.append(h('div', { class: 'cat' }, h('h3', { text: cat.title }),
            items.map(l => h('a', { href: '#' + l.id, 'data-id': l.id, 'aria-current': S.lesson?.id === l.id ? 'page' : null, text: l.title }))));
    }
    if (!nav.children.length) nav.append(h('p', { class: 'empty', text: 'No lesson matches. Try "tree", "hash" or "LeetCode 200".' }));
}

function route() {
    const raw = decodeURIComponent(location.hash.slice(1));
    const [id, stepText] = raw.split('@');
    const legacy = { array: 'insertion-sort', object: 'references' }[new URLSearchParams(location.search).get('demo')];
    const lesson = S.catalog.lessons.find(l => l.id === id) || S.catalog.lessons.find(l => l.id === legacy) || S.catalog.lessons[0];
    if (!lesson) return;
    const step = Number(stepText) > 0 ? Number(stepText) - 1 : 0;
    if (S.lesson?.id === lesson.id && S.trace) { show(step); return; }
    loadLesson(lesson, step);
}

async function loadLesson(lesson, step = 0) {
    stop();
    setStatus('Loading trace…');
    try {
        const res = await fetch('./' + lesson.trace);
        if (!res.ok) throw new Error('Trace not found');
        const trace = await res.json();
        useTrace(lesson, trace, step);
        setStatus('');
    } catch (err) {
        setStatus('Could not load this lesson: ' + err.message, true);
    }
    document.body.classList.remove('nav-open');
}

function useTrace(lesson, trace, step = 0) {
    const { steps, outAt } = normalize(trace);
    S.lesson = lesson; S.trace = trace; S.steps = steps; S.outAt = outAt;
    S.bps = new Set(); S.layouts = new Map(); colorCache.clear();
    S.firstSeen = new Map();
    steps.forEach((ev, i) => ev.heap.forEach(o => { if (!S.firstSeen.has(o.id)) S.firstSeen.set(o.id, i); }));
    S.calls = buildCalls(steps);
    S.callWidth = 0;
    $('export').disabled = !steps.length;
    renderLessonHead();
    renderSource();
    renderSpark();
    $('seek').max = Math.max(0, steps.length - 1);
    for (const a of document.querySelectorAll('#lesson-list a')) {
        if (a.dataset.id === lesson.id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    if (!steps.length) setStatus('No steps were recorded. Check the program output for errors.', true);
    show(Math.min(step, steps.length - 1));
}

function renderLessonHead() {
    const l = S.lesson;
    const cat = S.catalog.categories.find(c => c.id === l.category);
    $('crumb').textContent = cat ? cat.title : 'Recorded trace';
    $('title').textContent = l.title;
    document.title = l.title + ' · Java Execution Lab';
    $('question').textContent = l.question || '';
    $('chips').replaceChildren(...(l.complexity || []).slice(0, 4).map(([op, cost]) => h('span', { class: 'chip' }, op, h('b', { text: cost }))));
    const concept = $('concept');
    concept.replaceChildren();
    if (l.summary) {
        concept.append(
            h('div', { class: 'panel' },
                h('h2', { text: 'The idea' }), h('p', { text: l.summary }),
                l.rule && h('p', { class: 'rule' }, h('b', { text: 'Rule: ' }), l.rule),
                (l.pitfalls || []).length && h('h2', { text: 'Common mistakes', style: 'margin-top:16px' }),
                (l.pitfalls || []).length && h('ul', {}, l.pitfalls.map(p => h('li', { text: p })))),
            h('div', { class: 'panel' },
                h('h2', { text: 'Cost' }),
                h('table', { class: 'ctable' }, h('thead', {}, h('tr', {}, h('th', { text: 'Operation' }), h('th', { text: 'Cost' }), h('th', { text: 'Why' }))),
                    h('tbody', {}, (l.complexity || []).map(([op, cost, why]) => h('tr', {}, h('td', { text: op }), h('td', { class: 'o', text: cost }), h('td', { class: 'muted', text: why || '' }))))),
                (l.practice || []).length && h('h2', { text: 'Practice next', style: 'margin-top:16px' }),
                (l.practice || []).length && h('ul', {}, l.practice.map(p => h('li', { text: p })))));
    }
    const pager = $('pager');
    pager.replaceChildren();
    const list = S.catalog.lessons, at = list.findIndex(x => x.id === l.id);
    if (at > 0) pager.append(h('a', { href: '#' + list[at - 1].id }, h('small', { text: 'Previous' }), list[at - 1].title));
    if (at >= 0 && at < list.length - 1) pager.append(h('a', { class: 'next', href: '#' + list[at + 1].id }, h('small', { text: 'Next' }), list[at + 1].title));
}

// ------------------------------------------------------------------ source view
const KEYWORDS = new Set('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new package private protected public return short static super switch synchronized this throw throws transient try void volatile while var record true false null'.split(' '));
function highlight(line) {
    const out = [];
    const re = /(\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(\b\d[\d_]*[lLfFdD]?\b)|(\b[A-Za-z_$][\w$]*\b)|(\s+|.)/g;
    let m;
    while ((m = re.exec(line))) {
        if (m[1]) out.push(h('span', { class: 'tk-com', text: m[1] }));
        else if (m[2]) out.push(h('span', { class: 'tk-str', text: m[2] }));
        else if (m[3]) out.push(h('span', { class: 'tk-num', text: m[3] }));
        else if (m[4]) {
            if (KEYWORDS.has(m[4])) out.push(h('span', { class: 'tk-kw', text: m[4] }));
            else if (/^[A-Z]/.test(m[4])) out.push(h('span', { class: 'tk-type', text: m[4] }));
            else out.push(m[4]);
        } else out.push(m[5]);
    }
    return out;
}
function renderSource() {
    const notes = S.lesson.lineNotes || {};
    S.lines = (S.trace.source || '').split('\n').map((text, i) => {
        const n = i + 1;
        const gut = h('span', { class: 'gut', title: 'Toggle breakpoint', text: n });
        const row = h('span', { class: 'ln' + (notes[n] ? ' noted' : '') }, gut, h('span', { class: 'code' }, highlight(text)));
        gut.addEventListener('click', () => toggleBreakpoint(n));
        row._text = text;
        return row;
    });
    $('source').replaceChildren(...S.lines);
}
function toggleBreakpoint(n) {
    S.bps.has(n) ? S.bps.delete(n) : S.bps.add(n);
    S.lines[n - 1]?.classList.toggle('bp', S.bps.has(n));
    renderSpark();
    updateTransport();
}

function updateSource(ev, prev) {
    for (const row of S.lines) {
        row.classList.remove('cur', 'was');
        row.querySelector('.ghost')?.remove();
    }
    if (!ev) return;
    const row = S.lines[ev.line - 1];
    if (prev) S.lines[prev.line - 1]?.classList.add('was');
    if (!row) return;
    row.classList.add('cur');
    const top = ev.stack[0];
    if (top && !isLibFrame(top)) {
        const words = new Set(row._text.replace(/"(?:[^"\\]|\\.)*"/g, '').match(/[A-Za-z_$][\w$]*/g) || []);
        const parts = [];
        for (const [name, v] of Object.entries(top.locals || {})) {
            if (!words.has(name) || name === 'this') continue;
            parts.push(name + ' = ' + (isRef(v) ? label(v, ev._heap, 1) : prim(v)));
        }
        if (parts.length) row.append(h('span', { class: 'ghost', text: parts.slice(0, 5).join(', ') }));
    }
    const src = $('source');
    if (row.offsetTop < src.scrollTop + 20 || row.offsetTop > src.scrollTop + src.clientHeight - 40)
        src.scrollTop = Math.max(0, row.offsetTop - src.clientHeight / 3);
}

// ------------------------------------------------------------------ stepping
function show(index) {
    if (!S.steps.length) { updateTransport(); return; }
    S.cursor = Math.max(0, Math.min(index, S.steps.length - 1));
    const ev = S.steps[S.cursor], prev = S.steps[S.cursor - 1];
    updateSource(ev, prev);
    const top = ev.stack[0];
    $('where').textContent = (top ? shortMethod(top.method) + '()' : '') + '  line ' + ev.line;
    const note = S.lesson.lineNotes?.[ev.line];
    $('note').replaceChildren(...(note ? [h('b', { text: 'Line ' + ev.line + ': ' }), note] : []));
    renderChanges(ev, prev);
    const out = S.outAt[S.cursor] || '';
    $('output').textContent = out;
    $('out-note').textContent = S.cursor === S.steps.length - 1 ? 'program finished' : '';
    if (S.tab === 'structures') renderStructures(); else renderMemory();
    updateTransport();
    clearTimeout(S.hashTimer);
    S.hashTimer = setTimeout(() => {
        if (S.lesson.id !== 'custom') history.replaceState(null, '', '#' + S.lesson.id + (S.cursor ? '@' + (S.cursor + 1) : ''));
    }, 250);
}
function updateTransport() {
    const n = S.steps.length, c = S.cursor;
    $('seek').value = c;
    $('count').textContent = n ? `step ${c + 1} of ${n}` : '';
    $('back').disabled = $('first').disabled = c <= 0;
    $('next').disabled = $('last').disabled = $('over').disabled = $('out').disabled = c >= n - 1;
    $('cont').disabled = c >= n - 1 || !S.bps.size;
    $('play').innerHTML = S.timer ? '<svg viewBox="0 0 16 16"><path d="M3 2h4v12H3zM9 2h4v12H9z"/></svg>' : '<svg viewBox="0 0 16 16"><path d="M4 2v12l10-6z"/></svg>';
    $('play').setAttribute('aria-label', S.timer ? 'Pause' : 'Play');
    const head = $('spark').querySelector('.head');
    if (head && n > 1) { const x = (c / (n - 1)) * 1000; head.setAttribute('x1', x); head.setAttribute('x2', x); }
}
function stepOver() {
    const d = S.steps[S.cursor].depth;
    for (let i = S.cursor + 1; i < S.steps.length; i++) if (S.steps[i].depth <= d) return show(i);
    show(S.steps.length - 1);
}
function stepOut() {
    const d = S.steps[S.cursor].depth;
    for (let i = S.cursor + 1; i < S.steps.length; i++) if (S.steps[i].depth < d) return show(i);
    show(S.steps.length - 1);
}
function toBreakpoint() {
    for (let i = S.cursor + 1; i < S.steps.length; i++) if (S.bps.has(S.steps[i].line)) return show(i);
    show(S.steps.length - 1);
}
function play() {
    if (S.timer) return stop();
    if (S.cursor >= S.steps.length - 1) show(0);
    const tick = () => {
        if (S.cursor >= S.steps.length - 1) return stop();
        show(S.cursor + 1);
        if (S.bps.has(S.steps[S.cursor].line)) return stop();
        S.timer = setTimeout(tick, 650 / S.speed);
        updateTransport();
    };
    S.timer = setTimeout(tick, 120);
    updateTransport();
}
function stop() { clearTimeout(S.timer); S.timer = null; updateTransport(); }

function renderSpark() {
    const svg = $('spark');
    svg.replaceChildren();
    const n = S.steps.length;
    if (n < 2) return;
    const max = Math.max(...S.steps.map(e => e.depth), 1);
    svg.setAttribute('viewBox', '0 0 1000 26');
    const pts = S.steps.map((e, i) => [(i / (n - 1)) * 1000, 24 - (e.depth / max) * 20]);
    const line = pts.map(p => p.join(',')).join(' ');
    svg.append(s('polygon', { class: 'area', points: `0,26 ${line} 1000,26` }), s('polyline', { class: 'line', points: line }));
    S.steps.forEach((e, i) => { if (S.bps.has(e.line)) svg.append(s('line', { class: 'bp', x1: pts[i][0], x2: pts[i][0], y1: 0, y2: 26 })); });
    S.outAt.forEach((t, i) => { if (i && t.length > (S.outAt[i - 1] || '').length) svg.append(s('circle', { class: 'out', cx: pts[i][0], cy: 3, r: 2.2 })); });
    svg.append(s('line', { class: 'head', x1: 0, x2: 0, y1: 0, y2: 26 }));
}

// ------------------------------------------------------------------ narration
/** The previous step's copy of the current frame, or null if the current frame was just entered. */
function sameFrame(ev, prev) {
    if (!prev) return null;
    if (ev.depth > prev.depth - (ev.ret || []).length) return null;
    const top = ev.stack[0], ptop = prev.stack[prev.stack.length - ev.stack.length];
    return ptop && top && !isLibFrame(top) && ptop.method === top.method ? ptop : null;
}
/** Variable names to draw as flags: the top frame wins, deeper frames only add names not used above. */
function tagIndex(ev) {
    const tags = new Map(), used = new Set();
    const add = (id, name) => { if (!tags.has(id)) tags.set(id, []); tags.get(id).push(name); };
    for (const f of ev.stack) {
        if (isLibFrame(f)) continue;
        const here = [];
        for (const [n, v] of Object.entries(f.locals || {})) {
            if (n === 'this' || (n === 'args' && f.method === 'Main.main') || used.has(n)) continue;
            here.push(n);
            if (isRef(v)) add(v.ref, n);
        }
        here.forEach(n => used.add(n));
    }
    for (const [n, v] of Object.entries(ev.statics || {})) if (isRef(v) && !used.has(n)) add(v.ref, n);
    return tags;
}
function nameIndex(ev) {
    const names = new Map();
    const add = (id, name) => { if (!names.has(id)) names.set(id, []); if (!names.get(id).includes(name)) names.get(id).push(name); };
    ev.stack.forEach((f, depth) => {
        if (isLibFrame(f)) return;
        for (const [n, v] of Object.entries(f.locals || {})) if (isRef(v) && !(n === 'args' && f.method === 'Main.main')) add(v.ref, n);
    });
    for (const [n, v] of Object.entries(ev.statics || {})) if (isRef(v)) add(v.ref, n);
    return names;
}
function objName(id, ev, names) {
    const n = names.get(id);
    if (n) return n[0];
    const o = ev._heap.get(id);
    return o ? (o.kind === 'object' ? nodeLabel(o, ev._heap) : shortType(o.type)) : '#' + id;
}
function renderChanges(ev, prev) {
    const list = $('changes');
    const items = [];
    const add = (cls, ...parts) => items.push(h('li', { class: cls }, h('span', {}, ...parts)));
    const code = t => h('code', { text: t });
    if (!prev) {
        add('c-call', 'Program starts in ', code(shortMethod(ev.method) + '()'), '.');
    } else {
        const heap = ev._heap, pheap = prev._heap, names = nameIndex(ev);
        const exits = ev.ret || [];
        const closed = S.calls.filter(c => c.end === S.cursor && c.ret != null).sort((a, b) => b.start - a.start);
        for (const c of closed) if (!c.method.endsWith('<init>') && !/lambda\$/.test(c.method))
            add('c-ret', code(callLabel(c)), ' returned ', c.ret === 'void' ? 'nothing' : code(retLabel(c)));
        const calledNew = ev.depth > prev.depth - exits.length;
        if (calledNew) {
            const node = S.calls.filter(c => c.start === S.cursor).pop();
            if (node) add('c-call', 'Called ', code(callLabel(node)));
        }
        // locals of the current frame
        const top = ev.stack[0], ptop = sameFrame(ev, prev);
        if (ptop) {
            for (const [n, v] of Object.entries(top.locals || {})) {
                if (n === 'this') continue;
                const old = ptop.locals?.[n];
                if (old === undefined) add('c-new', code(n), ' = ', code(isRef(v) ? label(v, heap, 1) : prim(v)));
                else if (!same(old, v)) {
                    if (isRef(v) || isRef(old)) add('c-change', code(n), ' now points to ', code(isRef(v) ? label(v, heap, 1) : prim(v)));
                    else add('c-change', code(n), ': ', prim(old), ' → ', h('b', { text: prim(v) }));
                }
            }
        }
        for (const [n, v] of Object.entries(ev.statics || {})) {
            const old = prev.statics?.[n];
            if (old !== undefined && !same(old, v) && !isRef(v)) add('c-change', 'static ', code(n), ': ', prim(old), ' → ', h('b', { text: prim(v) }));
        }
        // heap objects
        let budget = 7;
        for (const o of ev.heap) {
            if (budget <= 0) break;
            const p = pheap.get(o.id);
            if (!p) {
                if (S.firstSeen.get(o.id) === S.cursor && (o.kind !== 'array' || names.has(o.id)) && budget-- > 0 && !isInnerArray(o, heap))
                    add('c-new', 'New ', code(o.kind === 'object' ? nodeLabel(o, heap) : label({ ref: o.id, type: o.type }, heap, 1)), names.has(o.id) ? [' as ', code(names.get(o.id)[0])] : '');
                continue;
            }
            const who = objName(o.id, ev, names);
            if (o.kind === 'array' || o.kind === 'object') {
                for (const sl of o.slots) {
                    const old = p.slots.find(x => x.name === sl.name);
                    if (old && !same(old.value, sl.value) && budget-- > 0) {
                        const target = o.kind === 'array' ? `${who}[${sl.name}]` : `${who}.${sl.name}`;
                        add('c-change', code(target), ': ', label(old.value, pheap, 0), ' → ', h('b', { text: label(sl.value, heap, 0) }));
                    }
                }
            } else if (o.kind === 'map' || o.kind === 'set' || o.kind === 'tree') {
                const key = e => JSON.stringify(e.k);
                const before = new Map((p.entries || []).map(e => [key(e), e])), after = new Map((o.entries || []).map(e => [key(e), e]));
                for (const [k, e] of after) {
                    const b = before.get(k);
                    if (!b && budget-- > 0) {
                        let where = '';
                        if (o.buckets) { const bk = o.buckets.find(bu => bu.chain.some(x => key(x) === k)); if (bk) where = bk.chain.length > 1 ? ` into bucket ${bk.i} (collision, chain of ${bk.chain.length})` : ` into bucket ${bk.i}`; }
                        add('c-new', code(who), ' added ', code(label(e.k, heap, 0) + (o.kind === 'set' || o.set ? '' : ' = ' + label(e.v, heap, 0))), where);
                    } else if (b && 'v' in e && !same(b.v, e.v) && budget-- > 0) add('c-change', code(who + '[' + label(e.k, heap, 0) + ']'), ': ', label(b.v, pheap, 0), ' → ', h('b', { text: label(e.v, heap, 0) }));
                }
                for (const [k, e] of before) if (!after.has(k) && budget-- > 0) add('c-change', code(who), ' removed ', code(label(e.k, pheap, 0)));
                if (o.capacity && p.capacity && o.capacity !== p.capacity) add('c-change', code(who), ` resized its table from ${p.capacity} to ${o.capacity} buckets`);
                if (o.linked && budget > 0 && same([...before.keys()].sort(), [...after.keys()].sort()) && !same([...before.keys()], [...after.keys()]))
                    add('c-change', code(who), ' moved an entry to the most-recent end');
                if (o.kind === 'tree' && o.root && p.root) {
                    const was = treeFacts(p.root), now = treeFacts(o.root);
                    const rotated = [...was.links].some(l => !now.links.has(l) && now.keys.has(l.split('|')[0]) && now.keys.has(l.split('|')[2]));
                    const recoloured = [...was.colors].some(([k, red]) => now.colors.has(k) && now.colors.get(k) !== red);
                    if (rotated) add('c-change', code(who), ' rotated nodes to stay balanced');
                    if (recoloured) add('c-change', code(who), ' recoloured nodes (red-black rules)');
                }
            } else if (['list', 'deque', 'heap', 'text'].includes(o.kind)) {
                const a = o.kind === 'text' ? o.text : o.items, b = o.kind === 'text' ? p.text : p.items;
                if (!same(a, b) && budget-- > 0) {
                    const fmt = (arr, hp) => o.kind === 'text' ? '"' + arr + '"' : arr.length <= 8 ? '[' + arr.map(x => label(x, hp, 0)).join(', ') + ']' : `${arr.length} items`;
                    add('c-change', code(who), ': ', fmt(b, pheap), ' → ', h('b', { text: fmt(a, heap) }));
                }
                if (o.capacity != null && p.capacity != null && o.capacity > p.capacity && p.capacity > 0) add('c-change', code(who), ` grew its backing array from ${p.capacity} to ${o.capacity} slots and copied everything over`);
                else if (o.capacity > 0 && !p.capacity) add('c-new', code(who), ` allocated its first backing array (${o.capacity} slots)`);
            }
        }
        const printed = (S.outAt[S.cursor] || '').slice((S.outAt[S.cursor - 1] || '').length);
        if (printed.trim()) add('c-out', 'Printed ', code(printed.trim().slice(0, 80)));
    }
    if (!items.length) items.push(h('li', { class: 'muted' }, 'Nothing in memory changed on the previous line (a comparison or a jump).'));
    list.replaceChildren(...items);
}
function isInnerArray(o, heap) {
    for (const x of heap.values()) if (x.kind === 'array' && x.slots.some(sl => isRef(sl.value) && sl.value.ref === o.id)) return true;
    return false;
}
function treeFacts(root) {
    const links = new Set(), colors = new Map(), keys = new Set();
    const walk = n => {
        if (!n) return;
        const k = JSON.stringify(n.k);
        keys.add(k); colors.set(k, n.red);
        if (n.l) links.add(k + '|L|' + JSON.stringify(n.l.k));
        if (n.r) links.add(k + '|R|' + JSON.stringify(n.r.k));
        walk(n.l); walk(n.r);
    };
    walk(root);
    return { links, colors, keys };
}

// ------------------------------------------------------------------ structures view
function objRefs(o) {
    const out = [];
    const add = v => { if (isRef(v)) out.push(v.ref); };
    if (o.kind === 'array' || o.kind === 'object') o.slots.forEach(sl => add(sl.value));
    else if (o.items) o.items.forEach(add);
    if (o.entries) o.entries.forEach(e => { add(e.k); add(e.v); });
    return out;
}
function reach(id, heap, seen = new Set()) {
    const stack = [id];
    while (stack.length) {
        const x = stack.pop();
        if (seen.has(x)) continue;
        seen.add(x);
        const o = heap.get(x);
        if (o) stack.push(...objRefs(o));
    }
    return seen;
}
function collectVars(ev) {
    const vars = [];
    ev.stack.forEach((f, depth) => {
        if (isLibFrame(f)) return;
        for (const [n, v] of Object.entries(f.locals || {})) {
            if (n === 'args' && f.method === 'Main.main') continue;
            vars.push({ name: n, value: v, depth, frame: f });
        }
    });
    for (const [n, v] of Object.entries(ev.statics || {})) vars.push({ name: n, value: v, depth: 'static' });
    return vars;
}
/** Integer variable `name`, from the nearest frame that can see object `id`. */
function intVar(ctx, name, id) {
    for (const f of ctx.ev.stack) {
        if (isLibFrame(f)) continue;
        const v = f.locals?.[name];
        if (v === undefined) continue;
        const sees = id == null || ctx.staticIds.has(id) || Object.values(f.locals).some(x => isRef(x) && x.ref === id);
        if (sees && INT_RE.test(v)) return Number(v);
        if (sees) return null;
    }
    const st = ctx.ev.statics?.[name];
    return st !== undefined && INT_RE.test(st) ? Number(st) : null;
}

/** Self-referencing user classes: linked lists, binary trees, tries. */
function linkedInfo(heap) {
    const types = new Map();
    for (const o of heap.values()) {
        if (o.kind !== 'object' || LIB.test(o.type)) continue;
        const info = types.get(o.type) || { self: new Set(), arrays: new Set() };
        for (const sl of o.slots) {
            if (!isRef(sl.value)) continue;
            const t = heap.get(sl.value.ref);
            if (sl.value.type === o.type) info.self.add(sl.name);
            else if (sl.value.type === o.type + '[]' || (t && t.type === o.type + '[]')) info.arrays.add(sl.name);
        }
        types.set(o.type, info);
    }
    for (const [t, info] of types) {
        if (!info.self.size && !info.arrays.size) { types.delete(t); continue; }
        info.shape = info.self.has('left') || info.self.has('right') ? 'bintree' : info.arrays.size ? 'ntree' : 'list';
    }
    return types;
}

function renderStructures() {
    const root = $('structures');
    const ev = S.steps[S.cursor];
    if (!ev) { root.replaceChildren(h('p', { class: 'empty', text: 'Pick a lesson to start.' })); return; }
    const prev = S.steps[S.cursor - 1];
    const heap = ev._heap;
    const viz = S.lesson.viz || {};
    const vars = collectVars(ev);
    const staticIds = new Set(Object.values(ev.statics || {}).filter(isRef).map(v => v.ref));
    const ctx = { ev, prev, heap, prevHeap: prev?._heap || new Map(), viz, vars, staticIds, names: nameIndex(ev) };
    root.replaceChildren(renderVarStrip(ctx));

    const types = linkedInfo(heap);
    // one drawing per self-referencing class: every Node of a linked list, every TreeNode of a tree
    const comp = new Map();
    const comps = [];
    for (const [type, info] of types) {
        const c = { type, info, members: [] };
        for (const o of heap.values()) if (o.type === type) { comp.set(o.id, c); c.members.push(o.id); }
        if (c.members.length) comps.push(c);
    }

    // choose what to draw
    const graphAdj = viz.graph ? vars.find(v => v.name === viz.graph.adj && isRef(v.value))?.value.ref : null;
    const candidates = [];
    const seenIds = new Set();
    for (const v of vars) {
        if (!isRef(v.value) || seenIds.has(v.value.ref)) continue;
        seenIds.add(v.value.ref);
        candidates.push(v.value.ref);
    }
    for (const c of comps) c.first = Math.min(...c.members.map(id => S.firstSeen.get(id) ?? 1e9));
    const order = id => comp.has(id) ? comp.get(id).first : (S.firstSeen.get(id) ?? 1e9);
    candidates.sort((a, b) => order(a) - order(b) || a - b);
    const covered = new Set();
    const cards = [];
    const shownComps = new Set();
    for (const id of candidates) {
        if (comp.has(id)) {
            const c = comp.get(id);
            if (!shownComps.has(c)) { shownComps.add(c); cards.push({ comp: c }); for (const m of c.members) reach(m, heap, covered); }
            continue;
        }
        if (covered.has(id)) continue;
        const o = heap.get(id);
        if (!o) continue;
        cards.push({ id });
        reach(id, heap, covered);
    }
    for (const c of comps) if (!shownComps.has(c) && c.members.some(m => !covered.has(m))) cards.push({ comp: c });
    // the lesson's main picture (graph, union-find forest) goes first; raw inputs like edge lists follow
    const lead = new Set([graphAdj, ...vars.filter(v => isRef(v.value) && v.name === viz.forest?.parent).map(v => v.value.ref)]);
    cards.sort((a, b) => (lead.has(b.id) ? 1 : 0) - (lead.has(a.id) ? 1 : 0));

    // tags for variables pointing inside drawn containers
    const tags = tagIndex(ev);
    ctx.tagsFor = id => (tags.get(id) || []);

    for (const card of cards) {
        let el = null;
        try {
            if (card.comp) el = renderComponent(ctx, card.comp);
            else if (card.id === graphAdj) el = renderGraph(ctx, heap.get(card.id));
            else el = renderObject(ctx, heap.get(card.id));
        } catch (err) {
            console.error(err);
            el = h('div', { class: 'struct' }, h('p', { class: 'empty', text: 'Could not draw ' + (ctx.names.get(card.id) || ['this object'])[0] }));
        }
        if (el) root.append(el);
    }
    const tree = renderCallTree(ctx);
    if (tree) root.append(tree);
    if (root.children.length === 1) root.append(h('p', { class: 'empty', text: 'No objects yet: only primitive variables, shown above.' }));
}

function renderVarStrip(ctx) {
    const { ev, prev } = ctx;
    const wrap = h('div', {});
    const top = ev.stack.find(f => !isLibFrame(f));
    const ptop = sameFrame(ev, prev);
    const chips = [];
    if (top) {
        for (const [n, v] of Object.entries(top.locals || {})) {
            if (n === 'args' && top.method === 'Main.main') continue;
            const old = ptop ? ptop.locals?.[n] : undefined;
            const changed = !!ptop && old !== undefined && !same(old, v);
            const fresh = !!ptop && old === undefined;
            chips.push(h('span', { class: 'var' + (changed ? ' changed' : fresh ? ' fresh' : '') },
                h('span', { class: 'n', text: n }), isRef(v) ? h('span', { class: 'mref', text: '→ ' + label(v, ev._heap, 1) }) : h('span', { text: prim(v) }),
                changed && !isRef(v) && !isRef(old) ? h('s', { text: prim(old) }) : null));
        }
    }
    for (const [n, v] of Object.entries(ev.statics || {})) {
        if (isRef(v)) continue;
        const old = prev?.statics?.[n];
        chips.push(h('span', { class: 'var' + (old !== undefined && old !== v ? ' changed' : '') }, h('span', { class: 'n', text: 'static ' + n }), h('span', { text: prim(v) })));
    }
    wrap.append(h('div', { class: 'vars' }, chips.length ? chips : h('span', { class: 'muted', text: 'No local variables yet.' })));
    const frames = [...ev.stack].reverse();
    const crumbs = [];
    frames.forEach((f, i) => {
        if (i) crumbs.push(h('span', { class: 'sep', text: '›' }));
        crumbs.push(h('span', { class: (i === frames.length - 1 ? 'top' : '') + (isLibFrame(f) ? ' lib' : ''), title: f.method + ' line ' + f.line, text: shortMethod(f.method) + (isLibFrame(f) ? ' (JDK)' : '') }));
    });
    wrap.append(h('div', { class: 'frames' }, h('span', { class: 'sep', text: 'Call stack:' }), crumbs));
    return wrap;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
function card(ctx, id, kindText, meta, body, extraNames) {
    const names = [...(ctx.names.get(id) || []), ...(extraNames || [])];
    const fresh = id != null && S.firstSeen.get(id) === S.cursor && S.cursor > 0;
    return h('section', { class: 'struct' + (fresh ? ' fresh' : '') },
        h('header', {}, h('span', { class: 'names', text: names.join(', ') || kindText }), names.length ? h('span', { class: 'kind', text: kindText }) : null, meta ? h('span', { class: 'meta' }, meta) : null),
        h('div', { class: 'scroll-x' }, body));
}
function ptrTag(name, up) { return h('span', { class: 'ptr' + (up ? ' up' : ''), style: `background:${colorFor(name)};border-bottom-color:${colorFor(name)}`, text: name }); }

// ---- arrays
function arrayOptions(ctx, o) {
    const names = ctx.names.get(o.id) || [];
    const v = ctx.viz;
    const pick = key => { for (const n of names) if (v[key]?.[n]) return v[key][n]; return null; };
    const has = key => names.some(n => (v[key] || []).includes(n));
    let pointerNames = pick('pointers');
    const top = ctx.ev.stack.find(f => !isLibFrame(f));
    if (!pointerNames && !Object.keys(v).length && top && (ctx.staticIds.has(o.id) || Object.values(top.locals || {}).some(x => isRef(x) && x.ref === o.id)))
        pointerNames = POINTER_GUESS.filter(n => n in (top.locals || {}));
    const pointers = new Map();
    for (const n of pointerNames || []) {
        const val = intVar(ctx, n, o.id);
        if (val == null || val < 0 || val > o.length) continue;
        if (!pointers.has(val)) pointers.set(val, []);
        pointers.get(val).push(n);
    }
    const win = pick('window');
    let range = null;
    if (win) { const a = intVar(ctx, win[0], o.id), b = intVar(ctx, win[1], o.id); if (a != null && b != null && a <= b) range = [a, b]; }
    const limName = pick('limit');
    const limit = limName ? intVar(ctx, limName, o.id) : null;
    return { pointers, range, limit, bars: has('bars'), heapTree: has('heapTree'), intervals: has('intervals'), grid: pick('grid') };
}
function isPrimArray(o) { return o.kind === 'array' && o.slots.every(sl => !isRef(sl.value)); }
function is2D(o, heap) {
    if (o.kind !== 'array' || !o.slots.length) return false;
    return o.slots.every(sl => sl.value === 'null' || (isRef(sl.value) && heap.get(sl.value.ref)?.kind === 'array' && isPrimArray(heap.get(sl.value.ref))));
}
function renderArrayCells(ctx, o, opt, displayValues) {
    const prev = ctx.prevHeap.get(o.id);
    const nums = o.slots.map(sl => Number(sl.value));
    const bars = opt.bars && nums.every(Number.isFinite);
    const max = bars ? Math.max(1, ...nums.map(Math.abs)) : 1;
    const row = h('div', { class: 'arr' + (bars ? ' bars' : '') });
    const count = Math.max(o.slots.length, opt.pointers ? Math.max(-1, ...opt.pointers.keys()) + 1 : 0);
    for (let i = 0; i < count; i++) {
        const sl = o.slots[i];
        const col = h('div', { class: 'col' });
        col.append(h('span', { class: 'idx', text: i }));
        if (sl) {
            const old = prev?.slots.find(x => x.name === sl.name);
            const changed = old && !same(old.value, sl.value);
            let cls = 'cell';
            if (opt.range && i >= opt.range[0] && i <= opt.range[1]) cls += ' win';
            if (changed) cls += ' changed';
            if (opt.limit != null && i >= opt.limit) cls += ' dim';
            const text = displayValues ? displayValues(sl.value) : label(sl.value, ctx.heap, 1);
            if (isRef(sl.value)) cls += ' ref'; else if (sl.value === 'null') cls += ' null';
            if (bars) {
                const hgt = Math.max(6, Math.round(Math.abs(Number(sl.value)) / max * 118));
                col.append(h('div', { class: 'bar-wrap' }, h('div', { class: cls, style: `height:${hgt}px;width:38px` })), h('span', { class: 'bv', text }));
            } else {
                col.append(h('div', { class: cls }, text, changed && !isRef(sl.value) ? h('s', { text: label(old.value, ctx.prevHeap, 0) }) : null));
            }
            const inner = isRef(sl.value) ? ctx.tagsFor(sl.value.ref).filter(n => !(ctx.names.get(o.id) || []).includes(n)) : [];
            if (inner.length) col.append(h('div', { class: 'ptrs' }, inner.map(n => ptrTag(n))));
        } else col.append(h('div', { class: 'cell spare', text: '' }));
        const ps = opt.pointers?.get(i);
        col.append(h('div', { class: 'ptrs' }, ps ? ps.map(n => ptrTag(n)) : null));
        row.append(col);
    }
    if (o.length > o.slots.length) row.append(h('div', { class: 'col' }, h('span', { class: 'idx' }), h('div', { class: 'cell spare', text: `+${o.length - o.slots.length}` })));
    return row;
}
function renderArray(ctx, o) {
    const opt = arrayOptions(ctx, o);
    const heap = ctx.heap;
    const elem = shortType(o.type.replace(/\[\]$/, '')) + '[]';
    if (opt.intervals) return card(ctx, o.id, elem, `${o.length} intervals`, renderIntervals(ctx, o.slots.map(sl => sl.value)));
    if (is2D(o, heap)) return card(ctx, o.id, shortType(o.type), `${o.length} × ${heap.get(o.slots.find(sl => isRef(sl.value))?.value.ref)?.length ?? 0}`, renderGrid(ctx, o, opt.grid));
    const body = h('div', {}, renderArrayCells(ctx, o, opt));
    if (opt.heapTree) body.append(renderArrayTree(ctx, o, opt));
    const forest = ctx.viz.forest && (ctx.names.get(o.id) || []).includes(ctx.viz.forest.parent);
    if (forest) body.append(renderForest(ctx, o));
    const meta = [`length ${o.length}`];
    if (opt.limit != null) meta.push(`, ${opt.limit} in use`);
    return card(ctx, o.id, elem, meta.join(''), body);
}
function renderGrid(ctx, o, cfg) {
    const heap = ctx.heap, prev = ctx.prevHeap;
    const rows = o.slots.map(sl => isRef(sl.value) ? heap.get(sl.value.ref) : null);
    const cols = Math.max(0, ...rows.map(r => r ? r.slots.length : 0));
    const cellVars = cfg?.cell || ['i', 'j'];
    let hr = intVar(ctx, cellVars[0], o.id), hc = intVar(ctx, cellVars[1], o.id);
    if (hr == null || hc == null) hr = hc = null;
    const values = rows.flatMap(r => r ? r.slots.map(sl => sl.value) : []);
    const charGrid = values.some(v => /^'.'$/.test(v));
    const nums = values.map(Number).filter(Number.isFinite);
    const max = Math.max(1, ...nums);
    const charColors = { "'1'": 'color-mix(in srgb, var(--new) 30%, var(--panel))', "'#'": 'color-mix(in srgb, var(--change) 30%, var(--panel))', "'0'": 'color-mix(in srgb, var(--accent) 12%, var(--panel))' };
    const table = h('table', { class: 'grid2d' });
    const head = h('tr', {}, h('th', {}));
    for (let c = 0; c < cols; c++) head.append(h('th', { class: c === hc ? 'hl' : '', text: cfg?.cols ? cfg.cols[c] ?? c : c }));
    table.append(head);
    rows.forEach((r, ri) => {
        const tr = h('tr', {}, h('th', { class: ri === hr ? 'hl' : '', text: cfg?.rows ? cfg.rows[ri] ?? ri : ri }));
        const pr = isRef(o.slots[ri].value) ? prev.get(o.slots[ri].value.ref) : null;
        for (let c = 0; c < cols; c++) {
            const v = r?.slots[c]?.value ?? '';
            const old = pr?.slots[c]?.value;
            let bg = '';
            if (charGrid) bg = charColors[v] || '';
            else if (cfg && Number(v) > 0) bg = `color-mix(in srgb, var(--accent) ${Math.round(Number(v) / max * 32)}%, var(--panel))`;
            tr.append(h('td', { class: (ri === hr && c === hc ? 'hit ' : '') + (old !== undefined && old !== v ? 'changed' : ''), style: bg ? `background:${bg}` : null, text: String(prim(v)).replace(/^'(.)'$/, '$1') }));
        }
        table.append(tr);
    });
    return table;
}
function renderIntervals(ctx, values) {
    const heap = ctx.heap;
    const pairs = values.map(v => isRef(v) ? heap.get(v.ref) : null).map(o => o && o.slots.length >= 2 ? { id: o.id, a: Number(o.slots[0].value), b: Number(o.slots[1].value) } : null).filter(Boolean);
    if (!pairs.length) return h('p', { class: 'empty', text: 'Empty.' });
    const lo = Math.min(...pairs.map(p => p.a)), hi = Math.max(...pairs.map(p => p.b));
    const W = 460, X = v => 30 + (v - lo) / Math.max(1, hi - lo) * (W - 60), rowH = 30;
    const svg = s('svg', { class: 'diagram', width: W, height: pairs.length * rowH + 30, viewBox: `0 0 ${W} ${pairs.length * rowH + 30}` });
    pairs.forEach((p, i) => {
        const y = 8 + i * rowH;
        const tags = ctx.tagsFor(p.id);
        const changed = (() => { const q = ctx.prevHeap.get(p.id); return q && !same(q.slots, heap.get(p.id).slots); })();
        svg.append(s('rect', { class: 'ibar' + (tags.length || changed ? ' hot' : ''), x: X(p.a), y, width: Math.max(4, X(p.b) - X(p.a)), height: 20, rx: 5 }));
        svg.append(s('text', { x: (X(p.a) + X(p.b)) / 2, y: y + 10, 'font-size': 12 }, `${p.a}–${p.b}`));
        tags.forEach((t, k) => drawTag(svg, t, X(p.b) + 10 + k * 64, y + 10, 'left'));
    });
    const ay = pairs.length * rowH + 14;
    svg.append(s('line', { class: 'axis', x1: 30, x2: W - 30, y1: ay, y2: ay }));
    for (const v of [lo, hi]) svg.append(s('text', { class: 'sub', x: X(v), y: ay + 10 }, v));
    return svg;
}

// ---- trees drawn with SVG
function drawTag(svg, name, x, y, anchor = 'center') {
    const w = name.length * 7.2 + 10;
    const x0 = anchor === 'left' ? x : x - w / 2;
    svg.append(s('rect', { class: 'tagbox', x: x0, y: y - 9, width: w, height: 18, rx: 5, fill: colorFor(name) }));
    svg.append(s('text', { class: 'tagtext', x: x0 + w / 2, y }, name));
    return w;
}
/** Lay out a tree: leaves get consecutive slots, parents sit over their children. */
function layoutTree(roots, kids, binary) {
    const pos = new Map();
    let next = 0, maxDepth = 0;
    function place(node, depth) {
        maxDepth = Math.max(maxDepth, depth);
        const ch = kids(node);
        if (binary) {
            const [l, r] = ch;
            if (l != null) place(l, depth + 1);
            const x = next++;
            if (r != null) place(r, depth + 1);
            pos.set(node, { x, y: depth });
            return;
        }
        const real = ch.filter(c => c != null);
        if (!real.length) { pos.set(node, { x: next++, y: depth }); return; }
        real.forEach(c => place(c, depth + 1));
        const xs = real.map(c => pos.get(c).x);
        pos.set(node, { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: depth });
    }
    for (const r of roots) { place(r, 0); next += binary ? 0.6 : 0.5; }
    return { pos, width: next, depth: maxDepth };
}
function treeSvg(layout, opts) {
    const dx = opts.dx || 50, dy = opts.dy || 62, pad = 26, topPad = opts.topPad ?? 30;
    const W = Math.max(80, layout.width * dx + pad * 2), H = (layout.depth + 1) * dy + topPad + 20;
    const svg = s('svg', { class: 'diagram', width: W, height: H, viewBox: `0 0 ${W} ${H}` });
    const P = n => { const p = layout.pos.get(n); return [pad + p.x * dx + dx / 2, topPad + p.y * dy + 16]; };
    return { svg, P, W, H };
}

function renderComponent(ctx, c) {
    if (c.info.shape === 'list') return renderLinkedList(ctx, c);
    return renderUserTree(ctx, c);
}
function valueFields(o, info) {
    return o.slots.filter(sl => !info.self.has(sl.name) && !info.arrays.has(sl.name));
}
function nodeText(o, info) {
    const f = valueFields(o, info).filter(sl => !isRef(sl.value) && sl.value !== 'null');
    const main = f.find(sl => ['val', 'value', 'key', 'data'].includes(sl.name)) || f.find(sl => sl.value !== 'true' && sl.value !== 'false');
    return main ? String(prim(main.value)) : '';
}
function renderLinkedList(ctx, c) {
    const heap = ctx.heap, info = c.info;
    const ids = [...c.members].sort((a, b) => (S.firstSeen.get(a) - S.firstSeen.get(b)) || a - b);
    const nextField = info.self.has('next') ? 'next' : [...info.self][0];
    const prevField = info.self.has('prev') ? 'prev' : null;
    const bw = 64, gap = 40, step = bw + gap, top = 40, bh = 34;
    const W = ids.length * step + 50, H = top + bh + 64;
    const svg = s('svg', { class: 'diagram', width: W, height: H, viewBox: `0 0 ${W} ${H}` });
    const X = new Map(ids.map((id, i) => [id, 14 + i * step]));
    const defs = s('defs');
    defs.append(arrowMarker('arr', 'var(--faint)'), arrowMarker('arr-back', 'var(--change)'), arrowMarker('arr-prev', 'var(--new)'));
    svg.append(defs);
    for (const id of ids) {
        const o = heap.get(id), p = ctx.prevHeap.get(id);
        const x = X.get(id);
        const changed = p && !same(p.slots, o.slots);
        const fresh = !p && S.cursor > 0;
        svg.append(s('rect', { class: 'node' + (fresh ? ' fresh' : changed ? ' changed' : ''), x, y: top, width: bw, height: bh, rx: 6 }));
        svg.append(s('line', { class: 'divider', x1: x + bw - 20, x2: x + bw - 20, y1: top, y2: top + bh }));
        svg.append(s('text', { x: x + (bw - 20) / 2, y: top + bh / 2 }, nodeText(o, info)));
        const nx = o.slots.find(sl => sl.name === nextField)?.value;
        const sx = x + bw - 10, sy = top + bh / 2;
        if (!isRef(nx)) svg.append(s('line', { class: 'nullx', x1: x + bw - 17, y1: top + bh - 6, x2: x + bw - 3, y2: top + 6 }));
        else if (X.has(nx.ref)) {
            const tx = X.get(nx.ref);
            if (tx === x + step) svg.append(s('path', { class: 'edge', d: `M${sx} ${sy} L${tx - 2} ${sy}`, 'marker-end': 'url(#arr)' }));
            else {
                const back = tx < x;
                const ty = top + bh, dip = 22 + Math.abs(tx - x) / step * 8;
                svg.append(s('path', { class: 'edge' + (back ? ' back' : ''), d: `M${sx} ${top + bh} C${sx} ${ty + dip}, ${tx + bw / 2} ${ty + dip}, ${tx + bw / 2} ${ty + 2}`, 'marker-end': back ? 'url(#arr-back)' : 'url(#arr)' }));
            }
        }
        if (prevField) {
            const pv = o.slots.find(sl => sl.name === prevField)?.value;
            if (isRef(pv) && X.has(pv.ref)) svg.append(s('path', { class: 'edge prevp', d: `M${x + 6} ${top + 6} C${x - 10} ${top - 12}, ${X.get(pv.ref) + bw - 6} ${top - 12}, ${X.get(pv.ref) + bw - 10} ${top + 2}`, 'marker-end': 'url(#arr-prev)' }));
        }
        let ty = top - 14, tags = ctx.tagsFor(id);
        tags.forEach((t, k) => drawTag(svg, t, x + bw / 2, ty - k * 20 + (tags.length > 1 ? 0 : 0)));
    }
    const names = [...new Set(ids.flatMap(id => ctx.tagsFor(id)))];
    const tallest = Math.max(1, ...ids.map(id => ctx.tagsFor(id).length));
    svg.setAttribute('viewBox', `0 ${-(tallest - 1) * 20} ${W} ${H + (tallest - 1) * 20}`);
    svg.setAttribute('height', H + (tallest - 1) * 20);
    return card(ctx, null, shortType(c.type) + ' linked list', plural(ids.length, 'node'), svg, names.length ? names : ['linked list']);
}
function arrowMarker(id, color) {
    const m = s('marker', { id, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
    m.append(s('path', { d: 'M0 0L10 5L0 10z', fill: color }));
    return m;
}
function renderUserTree(ctx, c) {
    const heap = ctx.heap, info = c.info;
    const binary = c.info.shape === 'bintree';
    const childIds = id => {
        const o = heap.get(id);
        if (binary) return ['left', 'right'].map(f => { const v = o.slots.find(sl => sl.name === f)?.value; return isRef(v) ? v.ref : null; });
        const out = [];
        for (const f of info.arrays) {
            const arr = heap.get(o.slots.find(sl => sl.name === f)?.value?.ref);
            if (arr) arr.slots.forEach((sl, i) => { if (isRef(sl.value)) out.push({ id: sl.value.ref, edge: arr.length === 26 ? String.fromCharCode(97 + i) : String(i) }); });
        }
        for (const f of info.self) { const v = o.slots.find(sl => sl.name === f)?.value; if (isRef(v)) out.push({ id: v.ref, edge: f }); }
        return out;
    };
    const pointed = new Set();
    for (const id of c.members) for (const ch of childIds(id)) if (ch != null) pointed.add(binary ? ch : ch.id);
    let roots = c.members.filter(id => !pointed.has(id)).sort((a, b) => S.firstSeen.get(a) - S.firstSeen.get(b));
    if (!roots.length) roots = [c.members[0]];
    const edgeLabel = new Map();
    const kids = id => binary ? childIds(id) : childIds(id).map(ch => { edgeLabel.set(ch.id, ch.edge); return ch.id; });
    const layout = layoutTree(roots, kids, binary);
    const maxTags = Math.max(0, ...[...layout.pos.keys()].filter(id => layout.pos.get(id).y === 0).map(id => ctx.tagsFor(id).length));
    const { svg, P } = treeSvg(layout, { dx: binary ? 46 : 44, dy: binary ? 58 : 60, topPad: 30 + Math.max(0, maxTags - 1) * 19 });
    for (const id of layout.pos.keys()) for (const ch of kids(id)) {
        if (ch == null || !layout.pos.has(ch)) continue;
        const [x1, y1] = P(id), [x2, y2] = P(ch);
        svg.append(s('line', { class: 'edge', x1, y1, x2, y2 }));
        if (edgeLabel.has(ch)) svg.append(s('text', { class: 'elabel', x: (x1 + x2) / 2 - 7, y: (y1 + y2) / 2 - 4 }, edgeLabel.get(ch)));
    }
    for (const id of layout.pos.keys()) {
        const o = heap.get(id), p = ctx.prevHeap.get(id);
        const [x, y] = P(id);
        const isEnd = o.slots.some(sl => /^(end|isEnd|isWord|word|terminal)$/.test(sl.name) && sl.value === 'true');
        const text = nodeText(o, info);
        const changed = p && !same(p.slots, o.slots);
        let cls = 'node' + (!p && S.cursor > 0 ? ' fresh' : changed ? ' changed' : '') + (isEnd ? ' endw' : '');
        svg.append(s('circle', { class: cls, cx: x, cy: y, r: text ? 17 : 11 }));
        if (isEnd) svg.append(s('circle', { cx: x, cy: y, r: 6, fill: 'var(--accent)' }));
        if (text) svg.append(s('text', { x, y }, text));
        ctx.tagsFor(id).forEach((t, k) => drawTag(svg, t, x, y - 30 - k * 19));
    }
    const kind = binary ? 'binary tree' : info.arrays.size ? 'trie / n-ary tree' : 'tree';
    const names = [...new Set(c.members.flatMap(id => ctx.tagsFor(id)))];
    return card(ctx, null, shortType(c.type) + ' ' + kind, plural(c.members.length, 'node'), svg, names.length ? names : [kind]);
}
function renderArrayTree(ctx, o, opt) {
    const n = opt.limit != null ? Math.min(opt.limit, o.slots.length) : o.slots.length;
    if (!n) return h('p', { class: 'empty', text: 'Tree view: empty.' });
    const kids = i => [2 * i + 1 < n ? 2 * i + 1 : null, 2 * i + 2 < n ? 2 * i + 2 : null];
    const layout = layoutTree([0], kids, true);
    const { svg, P } = treeSvg(layout, { dx: 44, dy: 54, topPad: 34 });
    const prev = ctx.prevHeap.get(o.id);
    for (let i = 1; i < n; i++) { const [x1, y1] = P((i - 1) >> 1), [x2, y2] = P(i); svg.append(s('line', { class: 'edge', x1, y1, x2, y2 })); }
    for (let i = 0; i < n; i++) {
        const [x, y] = P(i);
        const changed = prev && prev.slots[i] && prev.slots[i].value !== o.slots[i].value;
        svg.append(s('circle', { class: 'node' + (changed ? ' changed' : ''), cx: x, cy: y, r: 17 }));
        svg.append(s('text', { x, y }, label(o.slots[i].value, ctx.heap, 0)));
        svg.append(s('text', { class: 'sub', x: x + 20, y: y + 15 }, i));
        (opt.pointers?.get(i) || []).forEach((t, k) => drawTag(svg, t, x, y - 30 - k * 19));
    }
    return h('div', { style: 'margin-top:10px' }, h('div', { class: 'ring-label', text: 'Same array drawn as a tree: children of i are 2i + 1 and 2i + 2' }), svg);
}
function renderForest(ctx, o) {
    const n = o.slots.length;
    const parent = o.slots.map(sl => Number(sl.value));
    if (parent.some(p => !Number.isFinite(p) || p < 0 || p >= n)) return h('p', { class: 'empty', text: 'Forest view appears once every parent is set.' });
    const rankVar = ctx.vars.find(v => v.name === ctx.viz.forest.rank && isRef(v.value));
    const rank = rankVar ? ctx.heap.get(rankVar.value.ref)?.slots.map(sl => sl.value) : null;
    const roots = [...Array(n).keys()].filter(i => parent[i] === i);
    const kids = i => [...Array(n).keys()].filter(j => j !== i && parent[j] === i);
    const layout = layoutTree(roots, kids, false);
    const { svg, P } = treeSvg(layout, { dx: 48, dy: 56, topPad: 34 });
    const defs = s('defs'); defs.append(arrowMarker('uparr', 'var(--faint)')); svg.append(defs);
    const prev = ctx.prevHeap.get(o.id);
    for (let j = 0; j < n; j++) if (parent[j] !== j) {
        const [x1, y1] = P(j), [x2, y2] = P(parent[j]);
        const len = Math.hypot(x2 - x1, y2 - y1);
        svg.append(s('line', { class: 'edge' + (prev && prev.slots[j].value !== o.slots[j].value ? ' hot' : ''), x1, y1: y1, x2: x2 - (x2 - x1) / len * 19, y2: y2 - (y2 - y1) / len * 19, 'marker-end': 'url(#uparr)' }));
    }
    const tagNames = ['x', 'a', 'b', 'rootA', 'rootB'];
    const top = ctx.ev.stack.find(f => !isLibFrame(f));
    for (let i = 0; i < n; i++) {
        const [x, y] = P(i);
        svg.append(s('circle', { class: 'node' + (parent[i] === i ? ' visited' : ''), cx: x, cy: y, r: 16 }));
        svg.append(s('text', { x, y }, i));
        if (parent[i] === i && rank) svg.append(s('text', { class: 'sub', x: x + 20, y: y - 16, 'text-anchor': 'start' }, 'rank ' + rank[i]));
        tagNames.filter(t => top?.locals?.[t] === String(i)).forEach((t, k) => drawTag(svg, t, x, y - 29 - k * 19));
    }
    return h('div', { style: 'margin-top:10px' }, h('div', { class: 'ring-label', text: 'The same parent array as a forest: each tree is one set, its root names the set' }), svg);
}

// ---- java.util collections and plain objects
function renderObject(ctx, o) {
    switch (o.kind) {
        case 'array': return renderArray(ctx, o);
        case 'list': return renderList(ctx, o);
        case 'deque': return renderDeque(ctx, o);
        case 'heap': return renderPQ(ctx, o);
        case 'map': case 'set': return renderMap(ctx, o);
        case 'tree': return renderTreeMap(ctx, o);
        case 'text': return renderText(ctx, o);
        case 'string': return null;
        default: return renderPlain(ctx, o);
    }
}
function vertical(ctx, o) {
    const names = ctx.names.get(o.id) || [];
    return names.some(n => (ctx.viz.vertical || []).includes(n) || /stack/i.test(n));
}
function itemRow(ctx, o, items, prevItems, extra = {}) {
    const row = h('div', { class: 'arr' });
    items.forEach((v, i) => {
        const changed = prevItems && (i >= prevItems.length || !same(prevItems[i], v));
        const tags = isRef(v) ? ctx.tagsFor(v.ref) : [];
        row.append(h('div', { class: 'col' }, h('span', { class: 'idx', text: extra.indexLabel ? extra.indexLabel(i) : i }),
            h('div', { class: 'cell' + (changed ? ' changed' : '') + (isRef(v) ? ' ref' : '') }, label(v, ctx.heap, 1)),
            h('div', { class: 'ptrs' }, (extra.marks?.(i) || []).map(m => ptrTag(m)), tags.map(t => ptrTag(t)))));
    });
    for (let i = items.length; i < (extra.capacity || 0) && i < items.length + 40; i++)
        row.append(h('div', { class: 'col' }, h('span', { class: 'idx', text: i }), h('div', { class: 'cell spare', title: 'Allocated but unused', text: '' }), h('div', { class: 'ptrs' })));
    if (!items.length && !extra.capacity) row.append(h('div', { class: 'col' }, h('span', { class: 'idx' }), h('div', { class: 'cell spare', text: 'empty' }), h('div', { class: 'ptrs' })));
    return row;
}
function renderList(ctx, o) {
    const p = ctx.prevHeap.get(o.id);
    const meta = h('span', {}, 'size ', h('b', { text: o.size }), o.capacity != null && !o.linked ? [', capacity ', h('b', { text: o.capacity })] : '');
    if (vertical(ctx, o)) return card(ctx, o.id, o.impl, meta, renderVertical(ctx, [...o.items].reverse(), p && [...p.items].reverse()));
    const intervalsWanted = (ctx.names.get(o.id) || []).some(n => (ctx.viz.intervals || []).includes(n));
    if (intervalsWanted) return card(ctx, o.id, o.impl, meta, renderIntervals(ctx, o.items));
    const body = h('div', {}, itemRow(ctx, o, o.items, p?.items, { capacity: o.linked ? 0 : o.capacity }));
    if (o.linked) body.prepend(h('div', { class: 'ring-label', text: 'Doubly linked: each element is its own node with prev and next pointers' }));
    const grew = p && p.capacity > 0 && o.capacity > p.capacity;
    return card(ctx, o.id, o.impl, h('span', {}, grew ? h('span', { class: 'alert', text: `grew ${p.capacity} → ${o.capacity}  ` }) : null, meta), body);
}
function renderVertical(ctx, itemsTopFirst, prevTopFirst) {
    const wrap = h('div', { class: 'vstack' });
    itemsTopFirst.forEach((v, i) => {
        const changed = prevTopFirst && (prevTopFirst.length !== itemsTopFirst.length ? i === 0 : !same(prevTopFirst[i], v));
        wrap.append(h('div', { class: 'cell' + (changed ? ' changed' : '') }, h('span', { text: label(v, ctx.heap, 1) }), h('span', { class: 'idx', text: i === 0 ? 'top' : '' })));
    });
    if (!itemsTopFirst.length) wrap.append(h('div', { class: 'cell spare', text: 'empty' }));
    wrap.append(h('div', { class: 'floor' }));
    return wrap;
}
function renderDeque(ctx, o) {
    const p = ctx.prevHeap.get(o.id);
    const meta = h('span', {}, 'size ', h('b', { text: o.size }), ', ring capacity ', h('b', { text: o.capacity }));
    let body;
    if (vertical(ctx, o)) body = renderVertical(ctx, o.items, p?.items);
    else body = h('div', {}, itemRow(ctx, o, o.items, p?.items, { marks: i => [i === 0 ? 'front' : null, i === o.items.length - 1 ? 'back' : null].filter(Boolean) }));
    const wrap = h('div', {}, body);
    if (o.ring && o.capacity <= 40) {
        const ring = h('div', { class: 'arr' });
        o.ring.forEach((v, i) => {
            const marks = [i === o.head ? 'head' : null, i === o.tail ? 'tail' : null].filter(Boolean);
            const old = p?.ring?.[i];
            ring.append(h('div', { class: 'col' }, h('span', { class: 'idx', text: i }),
                h('div', { class: 'cell' + (v === 'null' ? ' null' : '') + (old !== undefined && !same(old, v) ? ' changed' : '') }, v === 'null' ? '' : label(v, ctx.heap, 0)),
                h('div', { class: 'ptrs' }, marks.map(m => h('span', { class: 'ptr', style: `background:${m === 'head' ? 'var(--accent)' : 'var(--muted)'};border-bottom-color:${m === 'head' ? 'var(--accent)' : 'var(--muted)'}`, text: m })))));
        });
        const ringBox = h('div', { class: 'ring' }, h('div', { class: 'ring-label', text: 'Backing circular array: head is the front, tail is the next free slot, both wrap around' }), h('div', { class: 'scroll-x' }, ring));
        if (o.capacity > 12 && S.lesson.id !== 'queue') {
            const d = h('details', { class: 'ring' }, h('summary', { class: 'ring-label', text: `Show the backing circular array (${o.capacity} slots)` }), ringBox);
            d.open = !!S.ringOpen; d.ontoggle = () => { S.ringOpen = d.open; };
            wrap.append(d);
        } else wrap.append(ringBox);
    }
    const grew = p && o.capacity > p.capacity;
    return card(ctx, o.id, o.impl, h('span', {}, grew ? h('span', { class: 'alert', text: `grew ${p.capacity} → ${o.capacity}  ` }) : null, meta), wrap);
}
function renderPQ(ctx, o) {
    const p = ctx.prevHeap.get(o.id);
    const n = o.items.length;
    const body = h('div', {});
    if (n) {
        const kids = i => [2 * i + 1 < n ? 2 * i + 1 : null, 2 * i + 2 < n ? 2 * i + 2 : null];
        const layout = layoutTree([0], kids, true);
        const { svg, P } = treeSvg(layout, { dx: 52, dy: 54, topPad: 24 });
        for (let i = 1; i < n; i++) { const [x1, y1] = P((i - 1) >> 1), [x2, y2] = P(i); svg.append(s('line', { class: 'edge', x1, y1, x2, y2 })); }
        for (let i = 0; i < n; i++) {
            const [x, y] = P(i);
            const changed = p && !same(p.items[i], o.items[i]);
            const text = label(o.items[i], ctx.heap, 1);
            const w = Math.max(34, text.length * 8 + 12);
            svg.append(s('rect', { class: 'node' + (changed ? ' changed' : '') + (i === 0 ? ' hot' : ''), x: x - w / 2, y: y - 15, width: w, height: 30, rx: 15 }));
            svg.append(s('text', { x, y, 'font-size': 12.5 }, text));
        }
        body.append(svg);
    }
    body.append(h('div', { class: 'ring-label', style: 'margin-top:8px', text: 'Backing array (index 0 is always the ' + (o.comparator ? 'first by the comparator' : 'smallest') + ')' }), itemRow(ctx, o, o.items, p?.items, {}));
    return card(ctx, o.id, 'PriorityQueue (binary heap)', h('span', {}, 'size ', h('b', { text: o.size }), ', capacity ', h('b', { text: o.capacity })), body);
}
function renderMap(ctx, o) {
    const p = ctx.prevHeap.get(o.id);
    const key = e => JSON.stringify(e.k);
    const before = new Map((p?.entries || []).map(e => [key(e), e]));
    const isSet = o.kind === 'set';
    const entryEl = e => {
        const b = before.get(key(e));
        const cls = 'entry' + (p && !b ? ' fresh' : b && !isSet && !same(b.v, e.v) ? ' changed' : '');
        return h('span', { class: cls, title: `hash ${e.h} → bucket ${e.h} & ${o.capacity - 1} = ${e.h & (o.capacity - 1)}` },
            label(e.k, ctx.heap, 1), isSet ? '' : [h('span', { class: 'arrow-r', text: ' = ' }), label(e.v, ctx.heap, 1)]);
    };
    const body = h('div', {});
    if (o.capacity) {
        const list = h('div', { class: 'buckets' });
        const used = new Map(o.buckets.map(b => [b.i, b]));
        let run = null;
        const flush = () => { if (run) { list.append(h('div', { class: 'bucket empty' }, h('span', { class: 'bi', text: run[0] }), h('span', { class: 'slot' }), run[0] === run[1] ? 'empty' : `empty buckets ${run[0]}–${run[1]}`)); run = null; } };
        for (let i = 0; i < o.capacity; i++) {
            const b = used.get(i);
            if (!b) { run = run ? [run[0], i] : [i, i]; continue; }
            flush();
            const chain = [];
            b.chain.forEach((e, k) => { if (k) chain.push(h('span', { class: 'arrow-r', text: '→' })); chain.push(entryEl(e)); });
            list.append(h('div', { class: 'bucket used' }, h('span', { class: 'bi', text: i }), h('span', { class: 'slot' }), h('span', { class: 'arrow-r', text: '→' }), chain,
                b.chain.length > 1 ? h('span', { class: 'alert', text: ' collision' }) : null));
        }
        flush();
        body.append(list);
    } else body.append(h('p', { class: 'empty', text: 'No bucket table yet: HashMap allocates it on the first put.' }));
    if (o.linked) {
        body.append(h('div', { class: 'order' }, h('span', { class: 'lbl', text: o.accessOrder ? 'Access order (least recent first):' : 'Insertion order:' }),
            o.entries.flatMap((e, i) => [i ? h('span', { class: 'arrow-r', text: '⇄' }) : null, entryEl(e)])));
    }
    const load = o.capacity ? (o.size / o.capacity).toFixed(2) : '0';
    const grew = p && p.capacity && o.capacity > p.capacity;
    const meta = h('span', {}, grew ? h('span', { class: 'alert', text: `resized ${p.capacity} → ${o.capacity}  ` }) : null,
        'size ', h('b', { text: o.size }), ', buckets ', h('b', { text: o.capacity }), ', load ', h('b', { text: load }), o.capacity ? [', resize after ', h('b', { text: o.threshold })] : '');
    return card(ctx, o.id, o.impl + (isSet ? ' (backed by a HashMap)' : ''), meta, body);
}
function renderTreeMap(ctx, o) {
    const p = ctx.prevHeap.get(o.id);
    const before = new Set((p?.entries || []).map(e => JSON.stringify(e.k)));
    const body = h('div', {});
    if (o.root) {
        const kids = n => [n.l, n.r];
        const layout = layoutTree([o.root], kids, true);
        const { svg, P } = treeSvg(layout, { dx: 50, dy: 58, topPad: 24 });
        const walk = n => { for (const c of [n.l, n.r]) if (c) { const [x1, y1] = P(n), [x2, y2] = P(c); svg.append(s('line', { class: 'edge', x1, y1, x2, y2 })); walk(c); } };
        walk(o.root);
        for (const n of layout.pos.keys()) {
            const [x, y] = P(n);
            const fresh = p && !before.has(JSON.stringify(n.k));
            svg.append(s('circle', { class: 'node ' + (n.red ? 'red' : 'black'), cx: x, cy: y, r: 18 }));
            if (fresh) svg.append(s('circle', { cx: x, cy: y, r: 23, fill: 'none', stroke: 'var(--new)', 'stroke-width': 2.4 }));
            svg.append(s('text', { class: 'onfill', x, y }, label(n.k, ctx.heap, 0)));
        }
        body.append(svg);
    } else body.append(h('p', { class: 'empty', text: 'Empty tree.' }));
    body.append(h('div', { class: 'order' }, h('span', { class: 'lbl', text: 'In-order (sorted):' }),
        o.entries.map(e => h('span', { class: 'entry' }, label(e.k, ctx.heap, 0), o.set ? '' : [h('span', { class: 'arrow-r', text: ' = ' }), label(e.v, ctx.heap, 0)]))));
    return card(ctx, o.id, o.impl + ' (red-black tree)', h('span', {}, 'size ', h('b', { text: o.size }), ', height ', h('b', { text: height(o.root) })), body);
}
function height(n) { return n ? 1 + Math.max(height(n.l), height(n.r)) : 0; }
function renderText(ctx, o) {
    const p = ctx.prevHeap.get(o.id);
    const chars = [...o.text].map(c => "'" + c + "'");
    const prevChars = p ? [...p.text].map(c => "'" + c + "'") : null;
    const row = itemRow(ctx, o, chars.map(c => c.slice(1, -1)), prevChars?.map(c => c.slice(1, -1)), { capacity: Math.min(o.capacity, o.size + 24) });
    return card(ctx, o.id, o.impl, h('span', {}, 'length ', h('b', { text: o.size }), ', capacity ', h('b', { text: o.capacity })), row);
}
function renderPlain(ctx, o) {
    const p = ctx.prevHeap.get(o.id);
    const grid = h('div', { class: 'fields' });
    for (const sl of o.slots) {
        const old = p?.slots.find(x => x.name === sl.name);
        grid.append(h('span', { class: 'fn', text: sl.name }), h('span', { class: 'fv' + (old && !same(old.value, sl.value) ? ' changed' : '') }, label(sl.value, ctx.heap, 1)));
    }
    if (!o.slots.length) grid.append(h('span', { class: 'fn', text: o.expanded === false ? '(not expanded)' : '(no fields)' }));
    return card(ctx, o.id, shortType(o.type), `object #${o.id}`, grid);
}

// ---- graph
function renderGraph(ctx, adjObj) {
    const cfg = ctx.viz.graph, heap = ctx.heap;
    const lists = adjObj.items.map(v => isRef(v) ? heap.get(v.ref) : null);
    const n = lists.length;
    const edgesOf = (lst) => (lst?.items || []).map(v => {
        if (!isRef(v)) return { to: Number(v) };
        const t = heap.get(v.ref);
        return t ? { to: Number(t.slots[0]?.value), w: t.slots[1]?.value } : null;
    }).filter(e => e && Number.isFinite(e.to));
    const adj = lists.map(edgesOf);
    if (!n) return card(ctx, adjObj.id, 'graph (adjacency list)', 'no nodes yet', h('p', { class: 'empty', text: 'The adjacency list is still empty; nodes appear as lists are added.' }));
    // stable layout from the final shape of this graph
    if (!S.layouts.has(adjObj.id)) {
        let final = adj;
        for (let i = S.steps.length - 1; i >= 0; i--) {
            const o = S.steps[i]._heap.get(adjObj.id);
            if (o) { final = o.items.map(v => isRef(v) ? S.steps[i]._heap.get(v.ref) : null).map(l => (l?.items || []).map(v => isRef(v) ? Number(S.steps[i]._heap.get(v.ref)?.slots[0]?.value) : Number(v))); break; }
        }
        final = final.map(l => l.map(e => typeof e === 'object' ? e.to : e));
        const level = new Array(n).fill(-1);
        if (cfg.directed) {
            const indeg = new Array(n).fill(0);
            final.forEach(l => l.forEach(t => indeg[t]++));
            let frontier = [...Array(n).keys()].filter(i => !indeg[i]), d = 0;
            const remaining = [...indeg];
            while (frontier.length) { const nxt = []; for (const u of frontier) { level[u] = Math.max(level[u], d); for (const t of final[u]) if (--remaining[t] === 0) nxt.push(t); } frontier = nxt; d++; }
        } else {
            for (let start = 0; start < n; start++) {
                if (level[start] >= 0) continue;
                const base = Math.max(0, ...level) + (start ? 1 : 0);
                level[start] = base; const q = [start];
                while (q.length) { const u = q.shift(); for (const t of final[u] || []) if (level[t] < 0) { level[t] = level[u] + 1; q.push(t); } }
            }
        }
        level.forEach((l, i) => { if (l < 0) level[i] = 0; });
        const byLevel = new Map();
        level.forEach((l, i) => { if (!byLevel.has(l)) byLevel.set(l, []); byLevel.get(l).push(i); });
        const maxCount = Math.max(...[...byLevel.values()].map(a => a.length));
        const pos = new Array(n);
        for (const [l, nodes] of byLevel) nodes.forEach((v, k) => { pos[v] = [50 + l * 116, 50 + (k + (maxCount - nodes.length) / 2) * 84]; });
        S.layouts.set(adjObj.id, { pos, W: 130 + Math.max(...level) * 116, H: 90 + (maxCount - 1) * 84 });
    }
    const { pos, W, H } = S.layouts.get(adjObj.id);
    const svg = s('svg', { class: 'diagram', width: W + 40, height: H + 20, viewBox: `0 -10 ${W + 40} ${H + 20}` });
    const defs = s('defs'); defs.append(arrowMarker('garr', 'var(--faint)'), arrowMarker('garr-hot', 'var(--accent)')); svg.append(defs);
    const top = ctx.ev.stack.find(f => !isLibFrame(f));
    const cur = (cfg.current || []).map(name => [name, top?.locals?.[name]]).filter(([, v]) => v !== undefined && INT_RE.test(v)).map(([nm, v]) => [nm, Number(v)]);
    const curNode = cur[0]?.[1], nextNode = cur[1]?.[1];
    const drawn = new Set();
    adj.forEach((list, u) => list.forEach(e => {
        const v = e.to;
        if (!pos[u] || !pos[v]) return;
        const key = cfg.directed ? u + '>' + v : Math.min(u, v) + '-' + Math.max(u, v);
        if (drawn.has(key)) return;
        drawn.add(key);
        const [x1, y1] = pos[u], [x2, y2] = pos[v];
        const len = Math.hypot(x2 - x1, y2 - y1) || 1;
        const hot = (u === curNode && v === nextNode) || (!cfg.directed && v === curNode && u === nextNode);
        const ex = x2 - (x2 - x1) / len * 22, ey = y2 - (y2 - y1) / len * 22;
        svg.append(s('line', { class: 'edge' + (hot ? ' hot' : ''), x1, y1, x2: cfg.directed ? ex : x2, y2: cfg.directed ? ey : y2, 'marker-end': cfg.directed ? (hot ? 'url(#garr-hot)' : 'url(#garr)') : null }));
        if (e.w != null) {
            const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
            svg.append(s('rect', { x: mx - 10, y: my - 9, width: 20, height: 18, rx: 4, fill: 'var(--panel)' }));
            svg.append(s('text', { class: 'elabel', x: mx, y: my }, e.w));
        }
    }));
    const labelsVar = cfg.labels ? collectVars(ctx.ev).find(v => v.name === cfg.labels && isRef(v.value)) : null;
    const labels = labelsVar ? heap.get(labelsVar.value.ref)?.slots.map(sl => sl.value) : null;
    const prevLabels = labelsVar ? ctx.prevHeap.get(labelsVar.value.ref)?.slots.map(sl => sl.value) : null;
    const queued = new Set();
    for (const v of ctx.vars) {
        if (!isRef(v.value) || !/queue|pq|stack|heap/i.test(v.name)) continue;
        const q = heap.get(v.value.ref);
        for (const it of q?.items || []) {
            if (!isRef(it)) queued.add(Number(it));
            else { const t = heap.get(it.ref); if (t?.slots?.[0]) queued.add(Number(t.slots[0].value)); }
        }
    }
    for (let i = 0; i < n; i++) {
        if (!pos[i]) continue;
        const [x, y] = pos[i];
        const lv = labels?.[i];
        const visited = lv != null && lv !== '-1' && lv !== '2147483647' && cfg.labelName !== 'in';
        const changed = prevLabels && prevLabels[i] !== lv;
        let cls = 'node' + (visited ? ' visited' : '') + (queued.has(i) ? ' queued' : '') + (changed ? ' changed' : '') + (i === curNode ? ' hot' : '');
        svg.append(s('circle', { class: cls, cx: x, cy: y, r: 20 }));
        svg.append(s('text', { x, y, 'font-weight': 600 }, i));
        if (lv != null) svg.append(s('text', { class: 'sub', x: x + 23, y: y + 19, 'text-anchor': 'start' }, `${cfg.labelName || cfg.labels} ${prim(lv) === '-1' ? '–' : prim(lv)}`));
        cur.filter(([, v]) => v === i).forEach(([nm], k) => drawTag(svg, nm, x, y - 32 - k * 19));
    }
    const legend = h('div', { class: 'legend', style: 'margin-top:6px' }, h('span', {}, h('i', { style: 'background:var(--accent-soft);border:1px solid var(--accent)' }), 'reached'), h('span', {}, h('i', { style: 'border:1.5px dashed var(--accent)' }), 'waiting in the queue'), h('span', {}, h('i', { style: 'background:var(--accent)' }), 'edge being checked'));
    return card(ctx, adjObj.id, (cfg.directed ? 'directed' : 'undirected') + (cfg.weighted ? ', weighted' : '') + ' graph (adjacency list)', `${plural(n, 'node')}, ${plural(drawn.size, 'edge')}`, h('div', {}, svg, legend));
}

// ---- call tree
function renderCallTree(ctx) {
    const visible = S.calls.filter(c => c.start <= S.cursor);
    const hidden = c => /<init>|<clinit>|lambda\$/.test(c.method) || c.method === 'Main.main';
    const recursion = S.calls.some(c => { for (let p = c.parent; p; p = p.parent) if (p.method === c.method && !hidden(c)) return true; return false; });
    if (!recursion && !S.lesson.viz?.callArgs) return null;
    const kidsOf = c => {
        const out = [];
        for (const k of c.children) { if (k.start > S.cursor) continue; if (hidden(k)) out.push(...kidsOf(k)); else out.push(k); }
        return out;
    };
    const mainNode = S.calls[0];
    if (!mainNode) return null;
    const roots = kidsOf(mainNode);
    if (!roots.length) return card(ctx, null, '', null, h('p', { class: 'empty', text: 'The call tree grows here once main calls a method.' }), ['Call tree']);
    const layout = layoutTree(roots, c => kidsOf(c), false);
    const labels = new Map([...layout.pos.keys()].map(c => [c, callLabel(c)]));
    if (!S.callWidth) S.callWidth = Math.max(...S.calls.filter(c => !hidden(c)).map(c => (callLabel(c) + (c.ret && c.ret !== 'void' ? ' → ' + retLabel(c) : '')).length));
    const dx = Math.max(64, Math.min(170, S.callWidth * 7.3 + 18));
    const { svg, P } = treeSvg(layout, { dx, dy: 52, topPad: 14 });
    const openNow = new Set();
    for (const c of S.calls) if (c.start <= S.cursor && (c.end == null || c.end > S.cursor)) openNow.add(c);
    let topOpen = null;
    for (const c of openNow) if (!hidden(c) && (!topOpen || c.start > topOpen.start)) topOpen = c;
    for (const c of layout.pos.keys()) for (const k of kidsOf(c)) {
        const [x1, y1] = P(c), [x2, y2] = P(k);
        svg.append(s('line', { class: 'edge' + (openNow.has(k) ? ' hot' : ''), x1, y1: y1 + 13, x2, y2: y2 - 13 }));
    }
    for (const c of layout.pos.keys()) {
        const [x, y] = P(c);
        const done = c.end != null && c.end <= S.cursor;
        const ret = done && c.ret != null && c.ret !== 'void' ? ' → ' + retLabel(c) : '';
        const text = labels.get(c);
        const w = Math.min(dx - 6, (text + ret).length * 7.3 + 14);
        const quick = done && c.end - c.start <= 1 && c.children.length === 0;
        svg.append(s('rect', { class: 'call' + (c === topOpen ? ' top' : openNow.has(c) ? ' open' : done ? ' done' : '') + (quick ? ' memo' : ''), x: x - w / 2, y: y - 13, width: w, height: 26, rx: 7 }));
        const t = s('text', { x, y, 'font-size': 12 });
        t.append(s('tspan', {}, text));
        if (ret) t.append(s('tspan', { class: 'ret' }, ret));
        svg.append(t);
        if (c === topOpen) svg.dataset.focus = x;
    }
    const total = S.calls.filter(c => !hidden(c)).length;
    const meta = h('span', {}, h('b', { text: visible.filter(c => !hidden(c)).length }), ` of ${total} calls so far`);
    const el = card(ctx, null, 'each box is one stack frame; green values are what it returned', meta, svg, ['Call tree']);
    requestAnimationFrame(() => {
        const box = el.querySelector('.scroll-x'), fx = Number(svg.dataset.focus);
        if (box && Number.isFinite(fx) && (fx < box.scrollLeft + 40 || fx > box.scrollLeft + box.clientWidth - 40)) box.scrollLeft = fx - box.clientWidth / 2;
    });
    return el;
}

// ------------------------------------------------------------------ memory view
let memEdges = [];
function renderMemory() {
    const root = $('memory');
    const ev = S.steps[S.cursor];
    if (!ev) return root.replaceChildren();
    const prevHeap = S.steps[S.cursor - 1]?._heap || new Map();
    memEdges = [];
    const stack = h('div', {}, h('h3', { text: 'Call stack (top first)' }));
    const heapCol = h('div', {}, h('h3', { text: 'Heap objects' }));
    const svg = s('svg', { id: 'edges', 'aria-hidden': 'true' });
    const slot = (name, value, changed) => {
        const box = h('div', { class: 'mslot' + (changed ? ' changed' : '') });
        const ref = isRef(value);
        const v = h('span', { class: ref ? 'mref' : '', text: ref ? '→ #' + value.ref : prim(value) });
        box.append(h('small', { text: name }), v);
        if (ref) memEdges.push([v, value.ref]);
        return box;
    };
    ev.stack.forEach((f, i) => {
        const c = h('div', { class: 'mcard' + (i === 0 ? ' topf' : '') + (isLibFrame(f) ? ' lib' : '') }, h('strong', { text: shortMethod(f.method) + '()  line ' + f.line }));
        for (const [n, v] of Object.entries(f.locals || {})) c.append(slot(n, v, false));
        if (isLibFrame(f)) c.append(h('small', { text: 'JDK code (not stepped into)' }));
        stack.append(c);
    });
    if (Object.keys(ev.statics || {}).length) {
        const c = h('div', { class: 'mcard' }, h('strong', { text: 'static fields of Main' }));
        for (const [n, v] of Object.entries(ev.statics)) c.append(slot(n, v, false));
        stack.append(c);
    }
    const objs = [...ev.heap].sort((a, b) => S.firstSeen.get(a.id) - S.firstSeen.get(b.id) || a.id - b.id);
    for (const o of objs) {
        const fresh = S.firstSeen.get(o.id) === S.cursor && S.cursor > 0;
        const c = h('div', { class: 'mcard' + (fresh ? ' fresh' : ''), id: 'obj-' + o.id }, h('strong', { text: shortType(o.type) + ' #' + o.id }));
        const old = prevHeap.get(o.id);
        if (o.kind === 'array' || o.kind === 'object' || o.kind === 'string') {
            const wrap = h('div', { class: o.kind === 'array' ? 'mslots' : '' });
            for (const sl of o.slots) {
                const prior = old?.slots.find(x => x.name === sl.name);
                wrap.append(slot(sl.name, sl.value, prior && !same(prior.value, sl.value)));
            }
            if (o.length > o.slots.length) c.append(h('small', { text: `first ${o.slots.length} of ${o.length}` }));
            c.append(wrap);
        } else {
            c.append(h('small', { text: summary(o) }));
            if (o.items) {
                const wrap = h('div', { class: 'mslots' });
                o.items.slice(0, 24).forEach((v, i) => wrap.append(slot(String(i), v, old?.items && !same(old.items[i], v))));
                c.append(wrap);
            } else {
                // maps and sets: one row per entry, key on the left and its value on the right
                const isSet = o.kind === 'set' || o.set;
                const before = new Map((old?.entries || []).map(e => [JSON.stringify(e.k), e]));
                const bucketOf = new Map();
                for (const b of o.buckets || []) for (const e of b.chain) bucketOf.set(JSON.stringify(e.k), b.i);
                for (const e of (o.entries || []).slice(0, 32)) {
                    const key = JSON.stringify(e.k), prior = before.get(key);
                    const changed = !!old && (!prior || (!isSet && !same(prior.v, e.v)));
                    const name = label(e.k, ev._heap, 0) + (bucketOf.has(key) ? `  (bucket ${bucketOf.get(key)})` : '');
                    c.append(isSet ? slot(name, 'in set', changed) : slot(name, e.v, changed));
                }
                if (!(o.entries || []).length) c.append(h('small', { text: ' (empty)' }));
            }
        }
        heapCol.append(c);
    }
    if (!objs.length) heapCol.append(h('p', { class: 'empty', text: 'No objects reachable from the variables yet.' }));
    root.replaceChildren(h('div', { class: 'mem' }, stack, heapCol, svg));
    requestAnimationFrame(drawMemEdges);
}
function summary(o) {
    switch (o.kind) {
        case 'list': return `${o.impl}: size ${o.size}` + (o.capacity != null ? `, capacity ${o.capacity}` : '');
        case 'deque': return `ArrayDeque: size ${o.size}, head ${o.head}, tail ${o.tail}`;
        case 'heap': return `PriorityQueue: size ${o.size}`;
        case 'map': case 'set': return `${o.impl}: size ${o.size}, ${o.capacity} buckets`;
        case 'tree': return `${o.impl}: size ${o.size}`;
        case 'text': return `${o.impl}: "${o.text}"`;
        default: return '';
    }
}
function drawMemEdges() {
    const svg = $('edges');
    if (!svg) return;
    svg.replaceChildren();
    const defs = s('defs'); defs.append(arrowMarker('marr', 'var(--accent)')); svg.append(defs);
    const base = svg.getBoundingClientRect();
    for (const [from, id] of memEdges) {
        const to = document.getElementById('obj-' + id);
        if (!to || !from.isConnected) continue;
        const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
        const x = a.right - base.left, y = a.top + a.height / 2 - base.top;
        const sameCol = x >= b.left - base.left;
        const dest = sameCol ? b.right - base.left : b.left - base.left, top = b.top + 12 - base.top;
        const bend = sameCol ? Math.max(x, dest) + 16 : (x + dest) / 2;
        svg.append(s('path', { d: `M${x} ${y} C${bend} ${y}, ${bend} ${top}, ${dest} ${top}`, fill: 'none', stroke: 'var(--accent)', 'stroke-opacity': .55, 'stroke-width': 1.4, 'marker-end': 'url(#marr)' }));
    }
}
window.addEventListener('resize', () => { if (S.tab === 'memory') drawMemEdges(); });

// ------------------------------------------------------------------ controls
function setStatus(text, err) { const st = $('status'); st.textContent = text; st.classList.toggle('err', !!err); }
function bindControls() {
    $('first').onclick = () => show(0);
    $('last').onclick = () => show(S.steps.length - 1);
    $('back').onclick = () => show(S.cursor - 1);
    $('next').onclick = () => show(S.cursor + 1);
    $('over').onclick = stepOver;
    $('out').onclick = stepOut;
    $('cont').onclick = toBreakpoint;
    $('play').onclick = play;
    $('speed').onchange = e => { S.speed = Number(e.target.value); };
    $('seek').oninput = e => show(Number(e.target.value));
    $('spark').addEventListener('click', e => {
        const r = e.currentTarget.getBoundingClientRect();
        show(Math.round((e.clientX - r.left) / r.width * (S.steps.length - 1)));
    });
    for (const tab of ['structures', 'memory']) $('tab-' + tab).onclick = () => {
        S.tab = tab;
        for (const t of ['structures', 'memory']) { $('tab-' + t).setAttribute('aria-selected', t === tab); $(t).hidden = t !== tab; }
        show(S.cursor);
    };
    $('search').oninput = e => buildSidebar(e.target.value);
    $('menu').onclick = () => { const open = document.body.classList.toggle('nav-open'); $('menu').setAttribute('aria-expanded', open); };
    $('theme').onclick = () => {
        const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem('jel-theme', next); } catch {}
    };
    document.addEventListener('keydown', e => {
        if (e.target.matches('textarea, input:not([type=range]), select, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey || !S.steps.length) return;
        const k = e.key;
        if (k === 'ArrowRight' && e.shiftKey) stepOver();
        else if (k === 'ArrowRight') show(S.cursor + 1);
        else if (k === 'ArrowLeft') show(S.cursor - 1);
        else if (k === ' ') play();
        else if (k === 'Home') show(0);
        else if (k === 'End') show(S.steps.length - 1);
        else if (k === 'o' || k === 'O') stepOut();
        else if (k === 'c' || k === 'C') toBreakpoint();
        else if (k === 'b' || k === 'B') toggleBreakpoint(S.steps[S.cursor].line);
        else return;
        e.preventDefault();
    });
    $('import').onchange = async e => {
        const file = e.target.files[0];
        if (!file) return;
        try {
            if (file.size > 40_000_000) throw new Error('Trace files must be under 40 MB.');
            const trace = JSON.parse(await file.text());
            if (![1, 2].includes(trace.version)) throw new Error('Unsupported trace version.');
            history.replaceState(null, '', '#');
            useTrace({ ...GENERIC, title: file.name.replace(/\.json$/, '') }, trace);
            setStatus('Opened ' + file.name + '. It stays in your browser.');
        } catch (err) { setStatus('Could not open the trace. ' + err.message, true); }
        finally { e.target.value = ''; }
    };
    $('export').onclick = () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(S.trace)], { type: 'application/json' }));
        const a = h('a', { href: url, download: (S.lesson.id || 'java') + '-trace.json' });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    $('mode').onchange = () => { $('harness').hidden = $('mode').value !== 'solution'; };
    $('code').value = 'import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Map<String, Integer> counts = new HashMap<>();\n        for (String word : "to be or not to be".split(" ")) {\n            counts.merge(word, 1, Integer::sum);\n        }\n        System.out.println(counts);\n    }\n}\n';
    $('run').onclick = runLocal;
}
async function runLocal() {
    $('run').disabled = true;
    setStatus('Compiling and recording…');
    const source = $('mode').value === 'solution'
        ? 'import java.util.*;\n' + $('code').value.replace(/\bpublic\s+class\s+Solution\b/, 'class Solution') +
          '\nclass Main {\n    public static void main(String[] args) throws Exception {\n' + $('call').value + '\n    }\n}\n'
        : $('code').value;
    try {
        const res = await fetch('/debug', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(source) });
        if (!res.ok) throw new Error('The local runner answered ' + res.status);
        const data = await res.json();
        const trace = { version: 2, source, events: data.events || [], error: data.error || '' };
        history.replaceState(null, '', '#');
        useTrace({ ...GENERIC }, trace);
        setStatus(data.events?.length ? 'Recorded. Step through it below.' : 'Nothing ran. Check the program output.', !data.events?.length);
    } catch (err) {
        setStatus(err.message, true);
    } finally { $('run').disabled = false; }
}

boot();
