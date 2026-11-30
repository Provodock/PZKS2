// ==========================================
// 1. ЛЕКСЕР І ПАРСЕР (Рекурсивний спуск -> AST)
// ==========================================
function parseExpression(str) {
    let pos = 0;
    const tokens = [];

    while (pos < str.length) {
        const char = str[pos];
        if (/\s/.test(char)) { pos++; continue; }

        if (/[a-zA-Z_]/.test(char)) {
            let val = '';
            while (pos < str.length && /[a-zA-Z0-9_]/.test(str[pos])) val += str[pos++];
            tokens.push({ type: 'Var', val });
        } else if (/[0-9]/.test(char) || (char === '.' && pos + 1 < str.length && /[0-9]/.test(str[pos + 1]))) {
            const start = pos;
            let raw = '';
            let dots = 0;
            while (pos < str.length && /[0-9.]/.test(str[pos])) {
                if (str[pos] === '.') {
                    dots++;
                    if (dots > 1) throw new Error(`Некоректне число біля позиції ${start}`);
                }
                raw += str[pos++];
            }
            tokens.push({ type: 'Num', val: parseFloat(raw), raw });
        } else if ('+-*/()'.includes(char)) {
            tokens.push({ type: 'Op', val: char });
            pos++;
        } else {
            throw new Error(`Невідомий символ '${char}' на позиції ${pos}`);
        }
    }

    let tPos = 0;
    const current = () => tokens[tPos];
    const consume = () => tokens[tPos++];

    function parseAddSub() {
        let node = parseMulDiv();
        while (current() && current().type === 'Op' && (current().val === '+' || current().val === '-')) {
            const op = consume().val;
            node = { type: 'Binary', val: op, left: node, right: parseMulDiv() };
        }
        return node;
    }

    function parseMulDiv() {
        let node = parseUnary();
        while (current() && current().type === 'Op' && (current().val === '*' || current().val === '/')) {
            const op = consume().val;
            node = { type: 'Binary', val: op, left: node, right: parseUnary() };
        }
        return node;
    }

    function parseUnary() {
        if (current() && current().type === 'Op' && (current().val === '+' || current().val === '-')) {
            const op = consume().val;
            const expr = parseUnary();
            if (op === '+') return expr;
            return { type: 'Unary', val: '-', expr };
        }
        return parsePrimary();
    }

    function parsePrimary() {
        const tok = consume();
        if (!tok) throw new Error('Неочікуваний кінець виразу');
        if (tok.type === 'Num' || tok.type === 'Var') return tok;
        if (tok.type === 'Op' && tok.val === '(') {
            const node = parseAddSub();
            if (!current() || consume().val !== ')') throw new Error("Пропущена закриваюча дужка ')'");
            return node;
        }
        throw new Error(`Неочікуваний токен '${tok.val}'`);
    }

    const ast = parseAddSub();
    if (tPos < tokens.length) throw new Error(`Неочікуваний токен '${current().val}'`);
    return ast;
}

// ==========================================
// 2. СПРОЩУВАЧ ТА ПОШУК ДІЛЕННЯ НА НУЛЬ
// ==========================================
const cloneNode = (n) => JSON.parse(JSON.stringify(n));
const isNum = (n) => n && n.type === 'Num';
const isZero = (n) => isNum(n) && Math.abs(n.val) < 1e-12;
const isOne = (n) => isNum(n) && Math.abs(n.val - 1) < 1e-12;

function makeNum(v) {
    const clean = Math.abs(v) < 1e-12 ? 0 : Number(v.toFixed(10));
    return { type: 'Num', val: clean, raw: String(clean) };
}

function stripMeta(n) {
    if (!n) return n;
    if (n.type === 'Num') return { type: 'Num', val: n.val };
    if (n.type === 'Var') return { type: 'Var', val: n.val };
    if (n.type === 'Unary') return { type: 'Unary', val: n.val, expr: stripMeta(n.expr) };
    if (n.type === 'Binary') return { type: 'Binary', val: n.val, left: stripMeta(n.left), right: stripMeta(n.right) };
    return n;
}

function areNodesEqual(a, b) {
    return JSON.stringify(stripMeta(a)) === JSON.stringify(stripMeta(b));
}

function astToString(node) {
    if (!node) return '';
    if (node.type === 'Num') return node.raw ?? String(node.val);
    if (node.type === 'Var') return node.val;
    if (node.type === 'Unary') return `(-${astToString(node.expr)})`;
    if (node.type === 'DivZero') return `(${astToString(node.left)} / 0)`;
    if (node.type === 'Binary') return `(${astToString(node.left)} ${node.val} ${astToString(node.right)})`;
    return '';
}

function simplifyOnce(node, foldConstants) {
    if (!node || node.type === 'Num' || node.type === 'Var' || node.type === 'DivZero') {
        return cloneNode(node);
    }

    if (node.type === 'Unary') {
        const expr = simplifyOnce(node.expr, foldConstants);
        if (node.val === '-' && expr.type === 'Unary' && expr.val === '-') return expr.expr; // -(-x) -> x
        if (isZero(expr)) return makeNum(0);
        if (foldConstants && isNum(expr)) return makeNum(-expr.val);
        return { type: 'Unary', val: '-', expr };
    }

    if (node.type === 'Binary') {
        const origRight = cloneNode(node.origRight ?? node.right);
        const left = simplifyOnce(node.left, foldConstants);
        const right = simplifyOnce(node.right, foldConstants);
        const op = node.val;

        if (foldConstants && isNum(left) && isNum(right)) {
            if (op === '+') return makeNum(left.val + right.val);
            if (op === '-') return makeNum(left.val - right.val);
            if (op === '*') return makeNum(left.val * right.val);
            if (op === '/') {
                if (isZero(right)) return { type: 'DivZero', left, right, origRight };
                return makeNum(left.val / right.val);
            }
        }

        if (op === '+') {
            if (isZero(left)) return right;
            if (isZero(right)) return left;
        } else if (op === '-') {
            if (isZero(right)) return left;
            if (areNodesEqual(left, right)) return makeNum(0); // x - x -> 0
            if (isZero(left)) return { type: 'Unary', val: '-', expr: right };
        } else if (op === '*') {
            if (isZero(left) || isZero(right)) return makeNum(0);
            if (isOne(left)) return right;
            if (isOne(right)) return left;
        } else if (op === '/') {
            if (isZero(right)) return { type: 'DivZero', left, right, origRight };
            if (isOne(right)) return left;
            if (isZero(left)) return makeNum(0);
        }

        const res = { type: 'Binary', val: op, left, right };
        if (op === '/') res.origRight = origRight;
        return res;
    }

    return cloneNode(node);
}

function fullSimplify(ast, foldConstants = false) {
    let curr = cloneNode(ast);
    let prev = '';
    for (let i = 0; i < 20; i++) {
        const serialized = JSON.stringify(curr);
        if (serialized === prev) break;
        prev = serialized;
        curr = simplifyOnce(curr, foldConstants);
    }
    return curr;
}

function findDivisionByZero(node, list = []) {
    if (!node) return list;
    if (node.type === 'DivZero') {
        list.push({
            numerator: astToString(node.left),
            originalDenominator: astToString(node.origRight),
            simplifiedDenominator: astToString(node.right)
        });
        return list;
    }
    if (node.type === 'Binary') {
        findDivisionByZero(node.left, list);
        findDivisionByZero(node.right, list);
    } else if (node.type === 'Unary') {
        findDivisionByZero(node.expr, list);
    }
    return list;
}

// ==========================================
// 3. ОПТИМІЗАТОР (Розкриття дужок + Спосіб 2 + Балансування за висотою)
// ==========================================
function getDepth(node) {
    if (!node || node.type === 'Num' || node.type === 'Var') return 0;
    if (node.type === 'Unary') return getDepth(node.expr) + 1;
    return Math.max(getDepth(node.left), getDepth(node.right)) + 1;
}

function collectAdditive(node, sign, out) {
    if (node.type === 'Binary' && node.val === '+') {
        collectAdditive(node.left, sign, out);
        collectAdditive(node.right, sign, out);
    } else if (node.type === 'Binary' && node.val === '-') {
        collectAdditive(node.left, sign, out);
        collectAdditive(node.right, -sign, out);
    } else if (node.type === 'Unary' && node.val === '-') {
        collectAdditive(node.expr, -sign, out);
    } else {
        out.push({ pos: sign === 1, node });
    }
}

function collectMultiplicative(node, inverted, out) {
    if (node.type === 'Binary' && node.val === '*') {
        collectMultiplicative(node.left, inverted, out);
        collectMultiplicative(node.right, inverted, out);
    } else if (node.type === 'Binary' && node.val === '/') {
        collectMultiplicative(node.left, inverted, out);
        collectMultiplicative(node.right, !inverted, out);
    } else {
        out.push({ pos: !inverted, node });
    }
}

function mergePair(a, b, mainOp, dualOp) {
    const h = Math.max(a.h, b.h) + 1;
    if (a.pos && b.pos) return { h, pos: true, node: { type: 'Binary', val: dualOp, left: a.node, right: b.node } };
    if (a.pos && !b.pos) return { h, pos: true, node: { type: 'Binary', val: mainOp, left: a.node, right: b.node } };
    if (!a.pos && b.pos) return { h, pos: true, node: { type: 'Binary', val: mainOp, left: b.node, right: a.node } };
    return { h, pos: false, node: { type: 'Binary', val: dualOp, left: a.node, right: b.node } };
}

function combineSigned(items, mainOp, dualOp, isMul) {
    let pool = items.map(it => ({ h: getDepth(it.node), pos: it.pos, node: it.node }));

    while (pool.length > 1) {
        const minH = Math.min(...pool.map(x => x.h));
        if (pool.every(x => x.h === minH)) {
            const next = [];
            for (let i = 0; i < pool.length; i += 2) {
                if (i + 1 < pool.length) next.push(mergePair(pool[i], pool[i + 1], mainOp, dualOp));
                else next.push(pool[i]);
            }
            pool = next;
        } else {
            const indexed = pool.map((item, idx) => ({ idx, h: item.h })).sort((a, b) => a.h - b.h || a.idx - b.idx);
            const [i1, i2] = [indexed[0].idx, indexed[1].idx].sort((a, b) => a - b);
            const merged = mergePair(pool[i1], pool[i2], mainOp, dualOp);
            pool[i1] = merged;
            pool.splice(i2, 1);
        }
    }

    const res = pool[0];
    if (!res.pos) {
        return isMul
            ? { type: 'Binary', val: '/', left: makeNum(1), right: res.node }
            : { type: 'Unary', val: '-', expr: res.node };
    }
    return res.node;
}

function optimizeAST(node) {
    if (!node || node.type === 'Num' || node.type === 'Var') return cloneNode(node);

    if (node.type === 'Unary') {
        const terms = [];
        collectAdditive(node, 1, terms);
        if (terms.length > 1 || terms[0].pos) {
            return combineSigned(terms.map(t => ({ pos: t.pos, node: optimizeAST(t.node) })), '-', '+', false);
        }
        return { type: 'Unary', val: '-', expr: optimizeAST(node.expr) };
    }

    if (node.type === 'Binary') {
        if (node.val === '+' || node.val === '-') {
            const terms = [];
            collectAdditive(node, 1, terms);
            return combineSigned(terms.map(t => ({ pos: t.pos, node: optimizeAST(t.node) })), '-', '+', false);
        }
        if (node.val === '*' || node.val === '/') {
            const factors = [];
            collectMultiplicative(node, false, factors);
            return combineSigned(factors.map(f => ({ pos: f.pos, node: optimizeAST(f.node) })), '/', '*', true);
        }
    }

    return cloneNode(node);
}

// ==========================================
// 4. ПЕРЕВІРКА ЕКВІВАЛЕНТНОСТІ (ЧИСЛОВІ ВИРАЗИ)
// ==========================================
function evaluateAST(node) {
    if (node.type === 'Num') return node.val;
    if (node.type === 'Var') throw new Error('HAS_VARS');
    if (node.type === 'Unary') return -evaluateAST(node.expr);
    const l = evaluateAST(node.left);
    const r = evaluateAST(node.right);
    if (node.val === '+') return l + r;
    if (node.val === '-') return l - r;
    if (node.val === '*') return l * r;
    if (node.val === '/') return l / r;
}

// ==========================================
// 5. ЯРУСИ ТА ВІЗУАЛІЗАЦІЯ (ТЕКСТ + SVG)
// ==========================================
function assignOpIds(root) {
    let id = 1;
    function walk(node) {
        if (!node || node.type === 'Num' || node.type === 'Var') return;
        if (node.type === 'Unary') {
            walk(node.expr);
            node.opId = `R${id++}`;
        } else if (node.type === 'Binary') {
            walk(node.left);
            walk(node.right);
            node.opId = `R${id++}`;
        }
    }
    walk(root);
}

const shortRef = (n) => n.opId || (n.type === 'Num' ? (n.raw ?? String(n.val)) : n.val);

function formatOpLabel(node) {
    if (node.type === 'Unary') return `${node.opId}: -${shortRef(node.expr)}`;
    return `${node.opId}: ${shortRef(node.left)} ${node.val} ${shortRef(node.right)}`;
}

function extractTiers(node, tiers = []) {
    if (!node) return tiers;
    if (node.type === 'Num' || node.type === 'Var') {
        if (!tiers[0]) tiers[0] = [];
        tiers[0].push(node.raw ?? String(node.val));
        return tiers;
    }

    const currLevel = getDepth(node);
    if (!tiers[currLevel]) tiers[currLevel] = [];
    tiers[currLevel].push(formatOpLabel(node));

    if (node.type === 'Unary') {
        extractTiers(node.expr, tiers);
    } else if (node.type === 'Binary') {
        extractTiers(node.left, tiers);
        extractTiers(node.right, tiers);
    }
    return tiers;
}

function renderTiers(ast) {
    assignOpIds(ast);
    const tiers = extractTiers(ast);
    const container = document.getElementById('tiersOutput');
    container.innerHTML = '';

    let opsCount = 0;
    let maxWidth = 0;

    for (let i = tiers.length - 1; i >= 0; i--) {
        if (!tiers[i]) continue;
        const isOp = i > 0;
        if (isOp) {
            opsCount += tiers[i].length;
            maxWidth = Math.max(maxWidth, tiers[i].length);
        }

        const row = document.createElement('div');
        row.className = 'tier-row';
        row.innerHTML = `<div class="tier-label">${i === 0 ? 'Операнди' : 'Ярус ' + i}</div>`;

        const nodesDiv = document.createElement('div');
        nodesDiv.className = 'tier-nodes';
        tiers[i].forEach(label => {
            nodesDiv.innerHTML += `<div class="t-node ${isOp ? 't-op' : ''}">${label}</div>`;
        });

        row.appendChild(nodesDiv);
        container.appendChild(row);
    }

    document.getElementById('statLevels').innerText = Math.max(0, tiers.length - 1);
    document.getElementById('statWidth').innerText = maxWidth;
    document.getElementById('statOps').innerText = opsCount;
}

function renderSVGTree(root) {
    const svg = document.getElementById('treeSvg');
    svg.innerHTML = '';

    const nodeRadius = 22;
    const vSpace = 85;
    const hSpace = 68;

    function buildLayout(node, depth = 1) {
        if (!node) return null;
        if (node.type === 'Num' || node.type === 'Var') {
            return { node, x: 0, y: depth * vSpace, children: [] };
        }
        const children = [];
        if (node.left) children.push(buildLayout(node.left, depth + 1));
        if (node.right) children.push(buildLayout(node.right, depth + 1));
        if (node.expr) children.push(buildLayout(node.expr, depth + 1));
        return { node, x: 0, y: depth * vSpace, children };
    }

    const layout = buildLayout(root);
    if (!layout) return;

    let currentX = 50;
    function assignX(info) {
        if (info.children.length === 0) {
            info.x = currentX;
            currentX += hSpace;
        } else {
            info.children.forEach(assignX);
            info.x = (info.children[0].x + info.children[info.children.length - 1].x) / 2;
        }
    }
    assignX(layout);

    const width = Math.max(300, currentX + 30);
    const height = (getDepth(root) + 1) * vSpace + 40;
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

    function drawEdge(x1, y1, x2, y2) {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', x1); line.setAttribute('y1', y1);
        line.setAttribute('x2', x2); line.setAttribute('y2', y2);
        line.setAttribute('class', 'tree-line');
        svg.appendChild(line);
    }

    function drawNode(info) {
        info.children.forEach(c => {
            drawEdge(info.x, info.y, c.x, c.y);
            drawNode(c);
        });

        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        const isOp = info.node.type === 'Binary' || info.node.type === 'Unary';
        g.setAttribute('class', `tree-node ${isOp ? 'op' : ''}`);

        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('cx', info.x); circle.setAttribute('cy', info.y);
        circle.setAttribute('r', nodeRadius);

        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('x', info.x); text.setAttribute('y', info.y);
        text.textContent = info.node.type === 'Num' ? (info.node.raw ?? info.node.val) : info.node.val;

        g.appendChild(circle);
        g.appendChild(text);
        svg.appendChild(g);
    }

    drawNode(layout);
}

// ==========================================
// 6. UI ТА ГОЛОВНА ЛОГІКА
// ==========================================
function processExpression() {
    const input = document.getElementById('exprInput').value.trim();
    const errBox = document.getElementById('errorBox');
    const sucBox = document.getElementById('successBox');
    const formulaBox = document.getElementById('formulaBox');
    const equivLine = document.getElementById('equivLine');

    errBox.classList.add('hidden');
    sucBox.classList.add('hidden');
    formulaBox.classList.add('hidden');
    equivLine.classList.add('hidden');

    if (!input) {
        errBox.innerHTML = '<strong>Помилка:</strong> Введіть арифметичний вираз.';
        errBox.classList.remove('hidden');
        return;
    }

    try {
        const rawAst = parseExpression(input);

        // Глибоке спрощення для виявлення всіх явних і прихованих ділень на 0
        const deepAst = fullSimplify(rawAst, true);
        const divErrors = findDivisionByZero(deepAst);

        if (divErrors.length > 0) {
            errBox.innerHTML = `<strong>Виявлено ділення на нуль (${divErrors.length}):</strong>` +
                divErrors.map((e, i) => `
                    <div class="div-err-item">
                        <strong>${i + 1}.</strong> Чисельник: <code>${e.numerator}</code> |
                        Знаменник: <code>${e.originalDenominator}</code>
                        ${e.originalDenominator !== e.simplifiedDenominator ? ` → <code>${e.simplifiedDenominator}</code>` : ' (дорівнює 0)'}
                    </div>
                `).join('');
            errBox.classList.remove('hidden');
            resetOutputs();
            return;
        }

        // Структурне спрощення (без згортання чисто числових тестів E1-E3)
        const simplifiedAst = fullSimplify(rawAst, false);
        const optAst = optimizeAST(simplifiedAst);

        document.getElementById('optFormula').textContent = astToString(optAst);
        formulaBox.classList.remove('hidden');

        try {
            const origVal = Number(evaluateAST(rawAst).toFixed(10));
            const optVal = Number(evaluateAST(optAst).toFixed(10));
            const ok = Math.abs(origVal - optVal) < 1e-9;
            document.getElementById('equivVal').textContent =
                `${origVal} == ${optVal} ${ok ? '✔ (еквівалентно)' : '✖ (розбіжність)'}`;
            equivLine.classList.remove('hidden');
        } catch (_) {
            // Вираз містить змінні — числова звірка не потрібна
        }

        renderTiers(optAst);
        renderSVGTree(optAst);

        sucBox.innerText = 'Успіх! Дерево паралельної форми побудовано та збалансовано.';
        sucBox.classList.remove('hidden');
    } catch (e) {
        errBox.innerHTML = `<strong>Помилка:</strong> ${e.message}`;
        errBox.classList.remove('hidden');
        resetOutputs();
    }
}

function resetOutputs() {
    document.getElementById('statLevels').innerText = '-';
    document.getElementById('statWidth').innerText = '-';
    document.getElementById('statOps').innerText = '-';
    document.getElementById('tiersOutput').innerHTML = '';
    document.getElementById('treeSvg').innerHTML = '';
}

function loadTest(expr) {
    document.getElementById('exprInput').value = expr;
    processExpression();
}

function clearAll() {
    document.getElementById('exprInput').value = '';
    document.getElementById('errorBox').classList.add('hidden');
    document.getElementById('successBox').classList.add('hidden');
    document.getElementById('formulaBox').classList.add('hidden');
    resetOutputs();
}

function switchTab(tabId, btn) {
    document.querySelectorAll('.tab-content').forEach(el => el.classList.add('hidden'));
    document.querySelectorAll('.tab-btn').forEach(el => el.classList.remove('active'));
    document.getElementById(tabId).classList.remove('hidden');
    if (btn) btn.classList.add('active');
}