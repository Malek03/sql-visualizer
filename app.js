(function () {
  'use strict';

  const sqlEditor = document.getElementById('sqlEditor');
  const syntaxHighlight = document.getElementById('syntaxHighlight');
  const errorHighlight = document.getElementById('errorHighlight');
  const ghostHighlight = document.getElementById('ghostHighlight');
  const lineNumbers = document.getElementById('lineNumbers');
  const tablesGrid = document.getElementById('tablesGrid');
  const emptyState = document.getElementById('emptyState');
  const tableCountBadge = document.getElementById('tableCountBadge');
  const selectBanner = document.getElementById('selectBanner');
  const selectBannerText = document.getElementById('selectBannerText');
  const selectQueryPreview = document.getElementById('selectQueryPreview');
  const editorStatus = document.getElementById('editorStatus');
  const statusText = document.getElementById('statusText');
  const tabHint = document.getElementById('tabHint');

  const btnAutoDemo = document.getElementById('btnAutoDemo');
  const btnEmptyDemo = document.getElementById('btnEmptyDemo');
  const btnEmptySample = document.getElementById('btnEmptySample');
  const btnLoadPreset = document.getElementById('btnLoadPreset');
  const presetMenu = document.getElementById('presetMenu');
  const btnClear = document.getElementById('btnClear');
  const btnThemeToggle = document.getElementById('btnThemeToggle');
  const themeIcon = document.getElementById('themeIcon');

  // Track previously rendered columns/rows so only new items animate
  let prevSnapshot = new Map();
  let demoTimer = null;
  let isDemoRunning = false;
  let currentSuggestion = '';
  let lastEvaluatedState = { databases: [], activeDbName: null, tables: [], activeSelect: null, lastAction: null };

  const PRESETS = {
    university: `-- 1. إنشاء قاعدة البيانات وتفعيلها
CREATE DATABASE university_db;
USE university_db;

-- 2. إنشاء جدول الأقسام (الجدول الأب)
CREATE TABLE departments (
  id INT PRIMARY KEY AUTO_INCREMENT,
  dept_name VARCHAR(60) NOT NULL UNIQUE
);

-- 3. إنشاء جدول الطلاب وربطه بجدول الأقسام (سهم العلاقة)
CREATE TABLE students (
  id INT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(60) NOT NULL,
  dept_id INT REFERENCES departments(id),
  grade INT DEFAULT 0
);

-- 4. إدراج البيانات في الجدولين
INSERT INTO departments (dept_name) VALUES
  ('علوم الحاسوب'),
  ('الذكاء الاصطناعي');

INSERT INTO students (name, dept_id, grade) VALUES
  ('أحمد علي', 1, 95),
  ('سارة حسن', 2, 88),
  ('عمر خالد', 2, 92);

-- 5. استعلام يضيء الصفوف المطابقة
SELECT * FROM students WHERE grade >= 90;`,

    students: `-- 1. إنشاء جدول الطلاب عموداً بعد عمود مع الخصائص
CREATE TABLE students (
  id INT PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(60) NOT NULL,
  email VARCHAR(100) UNIQUE,
  grade INT DEFAULT 0
);

-- 2. إدراج الصفوف
INSERT INTO students (name, email, grade) VALUES
  ('أحمد علي', 'ahmed@college.edu', 95),
  ('سارة حسن', 'sara@college.edu', 78),
  ('عمر خالد', 'omar@college.edu', 92),
  ('ليلى محمود', 'layla@college.edu', 84);

-- 3. استعلام يضيء الصفوف المطابقة
SELECT * FROM students WHERE grade >= 90;`,

    products: `CREATE TABLE products (
  sku INT PRIMARY KEY AUTO_INCREMENT,
  title VARCHAR(80) NOT NULL,
  category VARCHAR(40) DEFAULT 'عام',
  price DECIMAL(10,2) NOT NULL,
  stock INT DEFAULT 10
);

INSERT INTO products (title, category, price, stock) VALUES
  ('لابتوب برو', 'إلكترونيات', 1200, 5),
  ('سماعة لاسلكية', 'إلكترونيات', 150, 22),
  ('مكتب خشبي', 'أثاث', 320, 4),
  ('لوحة مفاتيح ميكانيكية', 'إلكترونيات', 95, 15);

SELECT title, price FROM products WHERE category = 'إلكترونيات' AND price > 100;`,

    emptyTable: `CREATE TABLE employees (
  
);`
  };

  const SNIPPETS = {
    database: `\nCREATE DATABASE school_db;\nUSE school_db;\n`,
    create: `\nCREATE TABLE new_table (\n  id INT PRIMARY KEY AUTO_INCREMENT,\n  name VARCHAR(50) NOT NULL\n);\n`,
    insert: `\nINSERT INTO students (name, email, grade) VALUES ('نور الهدى', 'noor@college.edu', 97);\n`,
    select: `\nSELECT * FROM students WHERE grade >= 90;\n`
  };

  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  const SQL_FUNCTIONS_LIST = [
    // Aggregate Functions
    'COUNT(*)', 'COUNT(', 'SUM(', 'AVG(', 'MIN(', 'MAX(',
    // String Functions
    'CONCAT(', 'UPPER(', 'LOWER(', 'LENGTH(', 'CHAR_LENGTH(', 'SUBSTRING(', 'SUBSTR(',
    'TRIM(', 'LTRIM(', 'RTRIM(', 'REPLACE(', 'LEFT(', 'RIGHT(', 'REVERSE(', 'INSTR(', 'LPAD(', 'RPAD(',
    // Math / Numeric Functions
    'ROUND(', 'CEIL(', 'CEILING(', 'FLOOR(', 'ABS(', 'MOD(', 'POWER(', 'POW(', 'SQRT(', 'RAND()', 'TRUNCATE(', 'SIGN(',
    // Date & Time Functions
    'NOW()', 'CURRENT_DATE', 'CURRENT_TIME', 'CURRENT_TIMESTAMP', 'CURDATE()', 'CURTIME()',
    'DATE(', 'YEAR(', 'MONTH(', 'DAY(', 'HOUR(', 'MINUTE(', 'SECOND(',
    'DATEDIFF(', 'DATE_ADD(', 'DATE_SUB(', 'DATE_FORMAT(', 'EXTRACT(',
    // Conditional / Null / Conversion
    'COALESCE(', 'IFNULL(', 'NULLIF(', 'IF(', 'CASE WHEN ', 'CAST(', 'CONVERT(',
    // Window Functions
    'ROW_NUMBER() OVER (', 'RANK() OVER (', 'DENSE_RANK() OVER (', 'LAG(', 'LEAD(', 'FIRST_VALUE(', 'LAST_VALUE('
  ];

  const SQL_FUNCTION_NAMES_RE = /\b(?:COUNT|SUM|AVG|MIN|MAX|CONCAT|UPPER|UCASE|LOWER|LCASE|LENGTH|CHAR_LENGTH|LEN|SUBSTRING|SUBSTR|TRIM|LTRIM|RTRIM|REPLACE|LEFT|RIGHT|REVERSE|INSTR|LPAD|RPAD|ROUND|CEIL|CEILING|FLOOR|ABS|MOD|POWER|POW|SQRT|RAND|TRUNCATE|SIGN|NOW|CURRENT_DATE|CURRENT_TIME|CURRENT_TIMESTAMP|CURDATE|CURTIME|DATE|YEAR|MONTH|DAY|HOUR|MINUTE|SECOND|DATEDIFF|DATE_ADD|DATE_SUB|DATE_FORMAT|EXTRACT|COALESCE|IFNULL|NULLIF|IF|CAST|CONVERT|ROW_NUMBER|RANK|DENSE_RANK|LAG|LEAD|FIRST_VALUE|LAST_VALUE)\b/i;

  function highlightSQL(code) {
    const tokenRegex = /(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'])*'|"(?:\\.|[^"])*"|\b(?:CREATE|DATABASE|USE|TABLE|IF|NOT|EXISTS|ALTER|ADD|DROP|COLUMN|INSERT|INTO|VALUES|SELECT|FROM|WHERE|AND|OR|IN|LIKE|IS|BETWEEN|ORDER|BY|ASC|DESC|LIMIT|UPDATE|SET|DELETE|AS|CASE|WHEN|THEN|ELSE|END|OVER|PARTITION|GROUP|HAVING|DISTINCT|JOIN|LEFT|RIGHT|INNER|OUTER|ON)\b|\b(?:COUNT|SUM|AVG|MIN|MAX|CONCAT|UPPER|UCASE|LOWER|LCASE|LENGTH|CHAR_LENGTH|LEN|SUBSTRING|SUBSTR|TRIM|LTRIM|RTRIM|REPLACE|LEFT|RIGHT|REVERSE|INSTR|LPAD|RPAD|ROUND|CEIL|CEILING|FLOOR|ABS|MOD|POWER|POW|SQRT|RAND|TRUNCATE|SIGN|NOW|CURRENT_DATE|CURRENT_TIME|CURRENT_TIMESTAMP|CURDATE|CURTIME|DATE|YEAR|MONTH|DAY|HOUR|MINUTE|SECOND|DATEDIFF|DATE_ADD|DATE_SUB|DATE_FORMAT|EXTRACT|COALESCE|IFNULL|NULLIF|CAST|CONVERT|ROW_NUMBER|RANK|DENSE_RANK|LAG|LEAD|FIRST_VALUE|LAST_VALUE)\b|\b(?:PRIMARY|FOREIGN|KEY|NULL|UNIQUE|AUTO_INCREMENT|AUTOINCREMENT|DEFAULT|REFERENCES|CONSTRAINT|CASCADE|RESTRICT|CHECK|SERIAL)\b|\b(?:INT|INTEGER|BIGINT|SMALLINT|TINYINT|VARCHAR|CHAR|NVARCHAR|TEXT|STRING|DECIMAL|NUMERIC|FLOAT|DOUBLE|REAL|BOOLEAN|BOOL|BIT|DATE|DATETIME|TIMESTAMP|TIME|YEAR|JSON|BLOB)\b|\b\d+(?:\.\d+)?\b|[=<>!]+|\*)/gi;

    let result = '';
    let lastIndex = 0;
    let match;

    while ((match = tokenRegex.exec(code)) !== null) {
      result += escapeHtml(code.slice(lastIndex, match.index));
      const tok = match[0];

      if (tok.startsWith('--') || tok.startsWith('/*')) {
        result += `<span class="tok-comment">${escapeHtml(tok)}</span>`;
      } else if (tok.startsWith("'") || tok.startsWith('"')) {
        result += `<span class="tok-str">${escapeHtml(tok)}</span>`;
      } else if (/^\d/.test(tok)) {
        result += `<span class="tok-num">${escapeHtml(tok)}</span>`;
      } else if (/^(PRIMARY|FOREIGN|KEY|NULL|UNIQUE|AUTO_INCREMENT|AUTOINCREMENT|DEFAULT|REFERENCES|CONSTRAINT|CASCADE|RESTRICT|CHECK|SERIAL)$/i.test(tok)) {
        result += `<span class="tok-constraint">${escapeHtml(tok)}</span>`;
      } else if (SQL_FUNCTION_NAMES_RE.test(tok)) {
        result += `<span class="tok-fn">${escapeHtml(tok)}</span>`;
      } else if (/^(INT|INTEGER|BIGINT|SMALLINT|TINYINT|VARCHAR|CHAR|NVARCHAR|TEXT|STRING|DECIMAL|NUMERIC|FLOAT|DOUBLE|REAL|BOOLEAN|BOOL|BIT|DATE|DATETIME|TIMESTAMP|TIME|YEAR|JSON|BLOB)$/i.test(tok)) {
        result += `<span class="tok-type">${escapeHtml(tok)}</span>`;
      } else if (/^[=<>!*]+$/.test(tok)) {
        result += `<span class="tok-op">${escapeHtml(tok)}</span>`;
      } else {
        result += `<span class="tok-kw">${escapeHtml(tok)}</span>`;
      }

      lastIndex = tokenRegex.lastIndex;
    }

    result += escapeHtml(code.slice(lastIndex));
    if (code.endsWith('\n')) result += ' ';
    return result;
  }

  function updateLineNumbers() {
    const lines = sqlEditor.value.split('\n').length;
    let nums = '';
    for (let i = 1; i <= lines; i++) {
      nums += i + (i < lines ? '\n' : '');
    }
    lineNumbers.textContent = nums;
  }

  function syncScroll() {
    syntaxHighlight.scrollTop = sqlEditor.scrollTop;
    syntaxHighlight.scrollLeft = sqlEditor.scrollLeft;
    errorHighlight.scrollTop = sqlEditor.scrollTop;
    errorHighlight.scrollLeft = sqlEditor.scrollLeft;
    ghostHighlight.scrollTop = sqlEditor.scrollTop;
    ghostHighlight.scrollLeft = sqlEditor.scrollLeft;
    lineNumbers.scrollTop = sqlEditor.scrollTop;
  }

  function renderErrorOverlay(code, errors) {
    if (!errors || errors.length === 0) {
      errorHighlight.innerHTML = '';
      return;
    }

    // Sort and merge/skip overlapping spans
    const sorted = [...errors]
      .filter((e) => e.start >= 0 && e.end > e.start && e.end <= code.length)
      .sort((a, b) => a.start - b.start);

    let html = '';
    let pos = 0;
    for (const err of sorted) {
      if (err.start < pos) continue;
      html += escapeHtml(code.slice(pos, err.start));
      html += `<span class="err-span">${escapeHtml(code.slice(err.start, err.end))}</span>`;
      pos = err.end;
    }
    html += escapeHtml(code.slice(pos));
    if (code.endsWith('\n')) html += ' ';
    errorHighlight.innerHTML = html;
  }

  const SQL_COMPLETIONS = [
    'CREATE DATABASE ',
    'USE ',
    'DROP DATABASE ',
    'CREATE TABLE ',
    'INSERT INTO ',
    'SELECT * FROM ',
    'PRIMARY KEY',
    'FOREIGN KEY (',
    'AUTO_INCREMENT',
    'NOT NULL',
    'UNIQUE',
    'DEFAULT ',
    'REFERENCES ',
    'VARCHAR(50)',
    'DECIMAL(10,2)',
    'INTEGER',
    'BOOLEAN',
    'VALUES (',
    'WHERE ',
    'ORDER BY ',
    'GROUP BY ',
    'HAVING ',
    'DISTINCT ',
    'UPDATE ',
    'DELETE FROM ',
    'ALTER TABLE ',
    'ADD COLUMN ',
    'DROP TABLE ',
    'LIMIT ',
    ...SQL_FUNCTIONS_LIST
  ];

  function getSQLSuggestion(code, cursorPos, state) {
    if (isDemoRunning) return '';
    if (sqlEditor.selectionStart !== sqlEditor.selectionEnd) return '';

    const before = code.slice(0, cursorPos);
    const after = code.slice(cursorPos);

    // Only show ghost text at the end of the current line
    if (after.length > 0 && after[0] !== '\n' && after[0] !== '\r') {
      return '';
    }

    const lastStmtStart = before.lastIndexOf(';') + 1;
    const activeStmt = before.slice(lastStmtStart);
    const trimmedStmt = activeStmt.trimStart();
    if (!trimmedStmt) return '';

    const tables = (state && state.tables) || [];
    const lastTable = tables.length > 0 ? tables[tables.length - 1] : null;
    const lineStart = before.lastIndexOf('\n') + 1;
    const currentLine = before.slice(lineStart);

    // 1. Context-aware completions after space
    if (/\s$/.test(activeStmt)) {
      // After CREATE DATABASE (space)
      if (/^CREATE\s+DATABASE\s+$/i.test(trimmedStmt)) {
        return 'school_db;\nUSE school_db;';
      }

      // After USE (space)
      if (/^USE\s+$/i.test(trimmedStmt)) {
        const dbs = ((state && state.databases) || []).filter((d) => d.isExplicit);
        if (dbs.length > 0) return `${dbs[dbs.length - 1].name};`;
      }

      // After REFERENCES (space)
      if (/\bREFERENCES\s+$/i.test(trimmedStmt) && lastTable) {
        const pkCol = lastTable.columns.find((c) => c.constraints.pk) || lastTable.columns[0];
        if (pkCol) return `${lastTable.name}(${pkCol.name})`;
      }

      // After CREATE TABLE <name> (space, no paren yet)
      if (/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[\w\u0600-\u06FF]+\s+$/i.test(trimmedStmt)) {
        return '(\n  id INT PRIMARY KEY AUTO_INCREMENT,\n  name VARCHAR(50) NOT NULL\n);';
      }

      // Inside CREATE TABLE (...): common column name -> type + constraint
      if (/^CREATE\s+TABLE\b/i.test(trimmedStmt) && trimmedStmt.includes('(') && !trimmedStmt.includes(')')) {
        if (/^\s*id\s+$/i.test(currentLine)) return 'INT PRIMARY KEY AUTO_INCREMENT,';
        if (/^\s*name\s+$/i.test(currentLine)) return 'VARCHAR(50) NOT NULL,';
        if (/^\s*email\s+$/i.test(currentLine)) return 'VARCHAR(100) UNIQUE,';
        if (/^\s*(age|grade|score|qty|stock|count)\s+$/i.test(currentLine)) return 'INT DEFAULT 0';
        if (/^\s*price\s+$/i.test(currentLine)) return 'DECIMAL(10,2) NOT NULL';
      }

      // After INSERT INTO (space)
      if (/^INSERT\s+INTO\s+$/i.test(trimmedStmt) && lastTable) {
        const nonAiCols = lastTable.columns
          .filter((c) => !c.constraints.autoIncrement)
          .map((c) => c.name);
        const colsPart = nonAiCols.length > 0 ? `(${nonAiCols.join(', ')}) ` : '';
        return `${lastTable.name} ${colsPart}VALUES (`;
      }

      // After INSERT INTO <tableName> (space)
      const insertTableMatch = trimmedStmt.match(/^INSERT\s+INTO\s+([\w\u0600-\u06FF]+)\s+$/i);
      if (insertTableMatch) {
        const tbl = tables.find((t) => t.name.toLowerCase() === insertTableMatch[1].toLowerCase());
        if (tbl) {
          const nonAiCols = tbl.columns
            .filter((c) => !c.constraints.autoIncrement)
            .map((c) => c.name);
          if (nonAiCols.length > 0) {
            return `(${nonAiCols.join(', ')}) VALUES (`;
          }
        }
        return 'VALUES (';
      }

      // After SELECT (space)
      if (/^SELECT\s+$/i.test(trimmedStmt) && lastTable) {
        return `* FROM ${lastTable.name} WHERE `;
      }

      // After SELECT ... FROM (space)
      if (/^SELECT\s+[\s\S]+\s+FROM\s+$/i.test(trimmedStmt) && lastTable) {
        return `${lastTable.name} WHERE `;
      }

      // After WHERE (space)
      const whereMatch = trimmedStmt.match(/^SELECT\s+[\s\S]+\s+FROM\s+([\w\u0600-\u06FF]+)\s+WHERE\s+$/i);
      if (whereMatch) {
        const tbl = tables.find((t) => t.name.toLowerCase() === whereMatch[1].toLowerCase()) || lastTable;
        if (tbl && tbl.columns.length > 0) {
          const preferred = tbl.columns.find((c) => !c.constraints.pk) || tbl.columns[0];
          return `${preferred.name} = `;
        }
      }

      return '';
    }

    // 2. Prefix completion on the current partial word
    const wordMatch = before.match(/([A-Za-z_][A-Za-z0-9_]*)$/);
    if (!wordMatch) return '';

    const prefix = wordMatch[1];
    const upperPrefix = prefix.toUpperCase();

    // Check table names if after FROM / INTO / TABLE / UPDATE
    if (/\b(?:FROM|INTO|TABLE|UPDATE)\s+[A-Za-z_][A-Za-z0-9_]*$/i.test(trimmedStmt)) {
      for (const tbl of tables) {
        if (tbl.name.toLowerCase().startsWith(prefix.toLowerCase()) && tbl.name.length > prefix.length) {
          return tbl.name.slice(prefix.length);
        }
      }
    }

    // Check column names if inside WHERE / SELECT / SET / ORDER BY
    if (/\b(?:WHERE|SELECT|SET|ORDER\s+BY|AND|OR)\b/i.test(trimmedStmt)) {
      for (const tbl of tables) {
        for (const col of tbl.columns) {
          if (col.name.toLowerCase().startsWith(prefix.toLowerCase()) && col.name.length > prefix.length) {
            return col.name.slice(prefix.length);
          }
        }
      }
    }

    // Special smart full-line start inside CREATE TABLE
    if (/^CREATE\s+TABLE\b/i.test(trimmedStmt) && trimmedStmt.includes('(') && !trimmedStmt.includes(')')) {
      if (/^\s*id?$/i.test(currentLine) && 'id'.startsWith(prefix.toLowerCase())) {
        return 'id INT PRIMARY KEY AUTO_INCREMENT,'.slice(prefix.length);
      }
    }

    // Match SQL keywords & snippets
    for (const candidate of SQL_COMPLETIONS) {
      if (candidate.startsWith(upperPrefix) && candidate.length > prefix.length) {
        return candidate.slice(prefix.length);
      }
    }

    return '';
  }

  function updateGhostOverlay(code) {
    const cursorPos = sqlEditor.selectionStart;
    currentSuggestion = getSQLSuggestion(code, cursorPos, lastEvaluatedState);

    if (!currentSuggestion) {
      ghostHighlight.innerHTML = '';
      tabHint.classList.add('hidden');
      return;
    }

    const before = code.slice(0, cursorPos);
    const after = code.slice(cursorPos);
    ghostHighlight.innerHTML =
      escapeHtml(before) +
      `<span class="ghost-text">${escapeHtml(currentSuggestion)}</span>` +
      escapeHtml(after);

    tabHint.classList.remove('hidden');
  }

  function formatCellValue(val) {
    if (val === null || val === undefined) {
      return { text: 'NULL', isNull: true };
    }
    if (typeof val === 'boolean') {
      return { text: val ? 'TRUE' : 'FALSE', isNull: false };
    }
    return { text: String(val), isNull: false };
  }

  function buildTableCard(table, db, prevColSet, prev, activeSelect) {
    const isSelectTarget =
      activeSelect &&
      activeSelect.tableName.toLowerCase() === table.name.toLowerCase() &&
      (!activeSelect.dbName || !db.isExplicit || activeSelect.dbName.toLowerCase() === db.name.toLowerCase());
    const selectAllCols =
      isSelectTarget && activeSelect.selectedColumns.includes('*');
    const selectedColSet = isSelectTarget && !selectAllCols
      ? new Set(activeSelect.selectedColumns.map((c) => c.toLowerCase()))
      : null;

    const card = document.createElement('article');
    card.className = 'table-card';
    card.dataset.tableKey = table.name.toLowerCase();
    if (table.status === 'building' || table.status === 'empty') {
      card.classList.add('building');
    }
    if (isSelectTarget) {
      card.classList.add('select-active');
    }

    const header = document.createElement('div');
    header.className = 'table-card-header';

    const statusMap = {
      empty: { label: 'جدول فارغ (بانتظار الأعمدة)', cls: 'empty-tbl' },
      building: { label: 'جاري تعريف الأعمدة...', cls: 'building' },
      ready: { label: 'جدول جاهز', cls: 'ready' }
    };
    const st = statusMap[table.status] || statusMap.ready;

    header.innerHTML = `
      <div class="table-identity">
        <div class="table-icon"><span class="material-symbols-rounded">table_chart</span></div>
        <span class="table-name">${escapeHtml(table.name)}</span>
        <span class="table-status-pill ${st.cls}">${st.label}</span>
      </div>
      <div class="table-meta">
        <span>${table.columns.length} أعمدة</span>
        <span>•</span>
        <span>${table.rows.length} صفوف</span>
      </div>
    `;
    card.appendChild(header);

    if (table.columns.length === 0) {
      const bp = document.createElement('div');
      bp.className = 'empty-table-blueprint';
      bp.innerHTML = `تم إنشاء جدول <strong>${escapeHtml(table.name)}</strong> فارغاً — أضف أول عمود داخل الأقواس <code>( ... )</code> ليظهر هنا فوراً.`;
      card.appendChild(bp);
      return card;
    }

    const scrollWrap = document.createElement('div');
    scrollWrap.className = 'visual-table-scroll';

    const tbl = document.createElement('table');
    tbl.className = 'visual-table';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');

    table.columns.forEach((col) => {
      const th = document.createElement('th');
      th.dataset.colKey = col.name.toLowerCase();
      if (!prevColSet.has(col.name.toLowerCase())) {
        th.classList.add('col-new');
      }
      const isColSelected =
        isSelectTarget &&
        (selectAllCols || (selectedColSet && selectedColSet.has(col.name.toLowerCase())));
      if (isColSelected && !selectAllCols) {
        th.classList.add('col-selected');
      }

      let badgesHtml = '';
      if (col.constraints.pk) badgesHtml += `<span class="attr-badge pk" title="PRIMARY KEY"><span class="material-symbols-rounded badge-ico">key</span> PK</span>`;
      if (col.constraints.autoIncrement) badgesHtml += `<span class="attr-badge" title="AUTO_INCREMENT"><span class="material-symbols-rounded badge-ico">exposure_plus_1</span> AI</span>`;
      if (col.constraints.notNull) badgesHtml += `<span class="attr-badge" title="NOT NULL"><span class="material-symbols-rounded badge-ico">emergency</span> NN</span>`;
      if (col.constraints.unique) badgesHtml += `<span class="attr-badge" title="UNIQUE"><span class="material-symbols-rounded badge-ico">fingerprint</span> UQ</span>`;
      if (col.constraints.defaultValue !== undefined) {
        badgesHtml += `<span class="attr-badge" title="DEFAULT"><span class="material-symbols-rounded badge-ico">push_pin</span> DEF: ${escapeHtml(String(col.constraints.defaultValue))}</span>`;
      }
      if (col.constraints.fk) {
        const fkText = typeof col.constraints.fk === 'string'
          ? col.constraints.fk
          : `${col.constraints.fk.table}.${col.constraints.fk.column}`;
        badgesHtml += `<span class="attr-badge fk" title="FOREIGN KEY"><span class="material-symbols-rounded badge-ico">link</span> FK → ${escapeHtml(fkText)}</span>`;
      }

      th.innerHTML = `
        <div class="col-header-top">
          <span class="col-name">${escapeHtml(col.name)}</span>
          <span class="col-type">${escapeHtml(col.type)}</span>
        </div>
        <div class="col-badges">${badgesHtml}</div>
      `;
      headRow.appendChild(th);
    });

    thead.appendChild(headRow);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    table.rows.forEach((row, rIdx) => {
      const tr = document.createElement('tr');
      if (rIdx >= prev.rowCount) {
        tr.classList.add('row-new');
      }

      if (isSelectTarget) {
        if (activeSelect.matchedRowIndices.has(rIdx)) {
          tr.classList.add('row-matched');
        } else {
          tr.classList.add('row-dimmed');
        }
      }

      table.columns.forEach((col) => {
        const td = document.createElement('td');
        const formatted = formatCellValue(row[col.name]);
        td.textContent = formatted.text;
        if (formatted.isNull) td.classList.add('null-val');

        if (
          isSelectTarget &&
          activeSelect.matchedRowIndices.has(rIdx) &&
          !selectAllCols &&
          selectedColSet &&
          selectedColSet.has(col.name.toLowerCase())
        ) {
          td.classList.add('cell-selected');
        }
        tr.appendChild(td);
      });

      tbody.appendChild(tr);
    });

    tbl.appendChild(tbody);
    scrollWrap.appendChild(tbl);
    card.appendChild(scrollWrap);

    if (table.rows.length === 0) {
      const noRows = document.createElement('div');
      noRows.className = 'no-rows-msg';
      noRows.textContent = 'لا توجد صفوف بعد — استخدم INSERT INTO لإدراج البيانات';
      card.appendChild(noRows);
    }

    return card;
  }

  function drawStageArrows(stage, stageIndex) {
    const svg = stage.querySelector('.relations-svg');
    const relations = stage._relations || [];
    if (!svg) return;

    if (relations.length === 0) {
      svg.innerHTML = '';
      return;
    }

    const stageRect = stage.getBoundingClientRect();
    if (stageRect.width === 0 || stageRect.height === 0) return;

    const arrowId = `rel-arrow-${stageIndex}`;
    const arrowErrId = `rel-arrow-err-${stageIndex}`;

    let svgContent = `
      <defs>
        <marker id="${arrowId}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="var(--violet)" />
        </marker>
        <marker id="${arrowErrId}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="var(--rose)" />
        </marker>
      </defs>
    `;

    relations.forEach((rel, idx) => {
      const fromCard = stage.querySelector(`[data-table-key="${CSS.escape(rel.fromTable.toLowerCase())}"]`);
      const toCard = stage.querySelector(`[data-table-key="${CSS.escape(rel.toTable.toLowerCase())}"]`);
      if (!fromCard || !toCard) return;

      const fromRectRaw = fromCard.getBoundingClientRect();
      const toRectRaw = toCard.getBoundingClientRect();

      const fromRect = {
        left: fromRectRaw.left - stageRect.left,
        right: fromRectRaw.right - stageRect.left,
        top: fromRectRaw.top - stageRect.top,
        bottom: fromRectRaw.bottom - stageRect.top
      };
      const toRect = {
        left: toRectRaw.left - stageRect.left,
        right: toRectRaw.right - stageRect.left,
        top: toRectRaw.top - stageRect.top,
        bottom: toRectRaw.bottom - stageRect.top
      };

      const fromTh = fromCard.querySelector(`[data-col-key="${CSS.escape(rel.fromCol.toLowerCase())}"]`);
      const toTh = toCard.querySelector(`[data-col-key="${CSS.escape(rel.toCol.toLowerCase())}"]`);

      const fromHeaderRect = fromTh ? fromTh.getBoundingClientRect() : fromRectRaw;
      const toHeaderRect = toTh ? toTh.getBoundingClientRect() : toRectRaw;

      const y1 = (fromHeaderRect.top + fromHeaderRect.height / 2) - stageRect.top;
      const y2 = (toHeaderRect.top + toHeaderRect.height / 2) - stageRect.top;

      let x1, x2, cx1, cx2;
      const laneOffset = 26 + (idx % 4) * 16;

      if (fromCard === toCard) {
        x1 = fromRect.left;
        x2 = toRect.left;
        cx1 = x1 - 46 - (idx % 3) * 14;
        cx2 = x2 - 46 - (idx % 3) * 14;
      } else if (fromRect.right + 14 < toRect.left) {
        x1 = fromRect.right;
        x2 = toRect.left;
        const spread = Math.max(36, (x2 - x1) * 0.55);
        cx1 = x1 + spread;
        cx2 = x2 - spread;
      } else if (toRect.right + 14 < fromRect.left) {
        x1 = fromRect.left;
        x2 = toRect.right;
        const spread = Math.max(36, (x1 - x2) * 0.55);
        cx1 = x1 - spread;
        cx2 = x2 + spread;
      } else {
        // Stacked vertically: route along the left gutter cleanly outside cards
        x1 = fromRect.left;
        x2 = toRect.left;
        const gutterX = Math.min(x1, x2) - laneOffset;
        cx1 = gutterX - 18;
        cx2 = gutterX - 18;
      }

      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx1.toFixed(1)} ${y1.toFixed(1)}, ${cx2.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      const midX = 0.125 * x1 + 0.375 * cx1 + 0.375 * cx2 + 0.125 * x2;
      const midY = 0.125 * y1 + 0.375 * y1 + 0.375 * y2 + 0.125 * y2;
      const label = `${rel.fromCol} → ${rel.toCol}`;
      const pillW = Math.max(66, label.length * 6.8 + 16);
      const clsInvalid = rel.valid ? '' : ' invalid';
      const markerRef = rel.valid ? arrowId : arrowErrId;

      svgContent += `
        <path class="rel-path-glow" d="${d}" />
        <path class="rel-path${clsInvalid}" d="${d}" marker-end="url(#${markerRef})" />
        <circle class="rel-origin-dot${clsInvalid}" cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="4.5" />
        <g transform="translate(${midX.toFixed(1)}, ${midY.toFixed(1)})">
          <rect class="rel-label-bg${clsInvalid}" x="${(-pillW / 2).toFixed(1)}" y="-10" width="${pillW.toFixed(1)}" height="20" rx="10" />
          <text class="rel-label-text${clsInvalid}" x="0" y="0">${escapeHtml(label)}</text>
        </g>
      `;
    });

    svg.setAttribute('viewBox', `0 0 ${stageRect.width} ${stageRect.height}`);
    svg.innerHTML = svgContent;
  }

  function drawAllRelationArrows() {
    const stages = tablesGrid.querySelectorAll('.db-stage');
    stages.forEach((stage, idx) => drawStageArrows(stage, idx));
  }

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => drawAllRelationArrows());
    ro.observe(tablesGrid);
  }
  window.addEventListener('resize', drawAllRelationArrows);

  function renderTables(state) {
    const { activeSelect, lastAction } = state;
    const databases = state.databases && state.databases.length > 0
      ? state.databases
      : (state.tables && state.tables.length > 0
        ? [{ name: 'default', isExplicit: false, isActive: true, tables: state.tables, relations: [] }]
        : []);

    const explicitDbCount = databases.filter((d) => d.isExplicit).length;
    const totalTables = databases.reduce((sum, d) => sum + d.tables.length, 0);

    if (explicitDbCount > 0) {
      const dbText = explicitDbCount === 1 ? 'قاعدة بيانات واحدة' : `${explicitDbCount} قواعد بيانات`;
      const tblText = totalTables === 1 ? 'جدول واحد' : `${totalTables} جداول`;
      tableCountBadge.textContent = `${dbText} • ${tblText}`;
    } else {
      tableCountBadge.textContent =
        totalTables === 1 ? 'جدول واحد' : `${totalTables} جداول`;
    }

    if (databases.length === 0) {
      emptyState.classList.remove('hidden');
      tablesGrid.innerHTML = '';
      selectBanner.classList.add('hidden');
      prevSnapshot.clear();
      updateStatus(lastAction, null, state.errors);
      return;
    }

    emptyState.classList.add('hidden');

    if (activeSelect) {
      selectBanner.classList.remove('hidden');
      const count = activeSelect.matchedRowIndices.size;
      let msg = `استعلام SELECT: تم إضاءة ${count} ${count === 1 ? 'صف مطابق' : 'صفوف مطابقة'} في جدول ${activeSelect.tableName}`;
      if (activeSelect.aggregates && activeSelect.aggregates.length > 0) {
        const aggSummary = activeSelect.aggregates
          .map((a) => `${a.label} = ${a.value === null ? 'NULL' : a.value}`)
          .join('  |  ');
        msg += `  —  [${aggSummary}]`;
      }
      selectBannerText.textContent = msg;
      selectQueryPreview.textContent = activeSelect.queryText;
    } else {
      selectBanner.classList.add('hidden');
    }

    const nextSnapshot = new Map();
    tablesGrid.innerHTML = '';

    databases.forEach((db) => {
      const stage = document.createElement('div');
      stage.className = 'db-stage';
      stage._relations = db.relations || [];

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'relations-svg');
      svg.setAttribute('aria-hidden', 'true');
      stage.appendChild(svg);

      if (db.tables.length === 0) {
        const emptyDb = document.createElement('div');
        emptyDb.className = 'empty-db-blueprint';
        emptyDb.innerHTML = `تم إنشاء قاعدة البيانات <strong>${escapeHtml(db.name)}</strong> — اكتب <code>CREATE TABLE ...</code> لبناء الجداول بداخلها.`;
        stage.appendChild(emptyDb);
      } else {
        const dbGrid = document.createElement('div');
        dbGrid.className = 'db-tables-grid';

        db.tables.forEach((table) => {
          const snapKey = `${db.isExplicit ? db.name.toLowerCase() : 'default'}::${table.name.toLowerCase()}`;
          const prev = prevSnapshot.get(snapKey) || { colNames: [], rowCount: 0 };
          const prevColSet = new Set(prev.colNames.map((c) => c.toLowerCase()));

          const card = buildTableCard(table, db, prevColSet, prev, activeSelect);
          dbGrid.appendChild(card);

          nextSnapshot.set(snapKey, {
            colNames: table.columns.map((c) => c.name),
            rowCount: table.rows.length
          });
        });

        stage.appendChild(dbGrid);
      }

      if (db.isExplicit) {
        const dbBox = document.createElement('section');
        dbBox.className = 'db-container' + (db.isActive ? ' active' : '');
        dbBox.dataset.dbName = db.name.toLowerCase();

        const relCount = (db.relations || []).length;
        const dbHeader = document.createElement('div');
        dbHeader.className = 'db-header';
        dbHeader.innerHTML = `
          <div class="db-identity">
            <div class="db-icon"><span class="material-symbols-rounded">database</span></div>
            <span class="db-name">${escapeHtml(db.name)}</span>
            ${db.isActive ? '<span class="db-active-pill">نشطة (USE)</span>' : ''}
          </div>
          <div class="db-meta">
            <span>${db.tables.length} ${db.tables.length === 1 ? 'جدول' : 'جداول'}</span>
            <span>•</span>
            <span>${relCount} ${relCount === 1 ? 'علاقة' : 'علاقات'}</span>
          </div>
        `;
        dbBox.appendChild(dbHeader);
        dbBox.appendChild(stage);
        tablesGrid.appendChild(dbBox);
      } else {
        tablesGrid.appendChild(stage);
      }
    });

    prevSnapshot = nextSnapshot;
    updateStatus(lastAction, activeSelect, state.errors);
    requestAnimationFrame(drawAllRelationArrows);
  }

  function updateStatus(lastAction, activeSelect, errors) {
    editorStatus.className = 'editor-status';
    if (errors && errors.length > 0) {
      editorStatus.classList.add('status-warn');
      const extra = errors.length > 1 ? ` (+${errors.length - 1} أخطاء أخرى)` : '';
      statusText.textContent = `خطأ: ${errors[0].message}${extra}`;
      return;
    }
    if (!lastAction) {
      statusText.textContent = 'جاهز — اكتب استعلاماً ليتم بناؤه صورياً';
      return;
    }

    switch (lastAction.type) {
      case 'CREATE_DB':
        editorStatus.classList.add('status-ok');
        statusText.textContent = `تم إنشاء قاعدة البيانات "${lastAction.dbName}"`;
        break;
      case 'USE_DB':
        editorStatus.classList.add('status-ok');
        statusText.textContent = `تم تفعيل قاعدة البيانات "${lastAction.dbName}"`;
        break;
      case 'DROP_DB':
        editorStatus.classList.add('status-ok');
        statusText.textContent = `تم حذف قاعدة البيانات "${lastAction.dbName}"`;
        break;
      case 'CREATE':
        editorStatus.classList.add('status-ok');
        statusText.textContent = `تم بناء جدول "${lastAction.tableName}" (${lastAction.colCount} أعمدة)`;
        break;
      case 'ALTER':
        editorStatus.classList.add('status-ok');
        statusText.textContent = `تم تحديث بنية جدول "${lastAction.tableName}"`;
        break;
      case 'INSERT':
        editorStatus.classList.add('status-ok');
        statusText.textContent = `تم إدراج ${lastAction.insertedCount} ${lastAction.insertedCount === 1 ? 'صف' : 'صفوف'} في جدول "${lastAction.tableName}"`;
        break;
      case 'SELECT':
        editorStatus.classList.add('status-select');
        statusText.textContent = `استعلام SELECT: تم إضاءة ${activeSelect ? activeSelect.matchedRowIndices.size : 0} صفوف مطابقة`;
        break;
      case 'UPDATE':
        editorStatus.classList.add('status-ok');
        statusText.textContent = `تم تحديث ${lastAction.updated} صفوف في "${lastAction.tableName}"`;
        break;
      case 'DELETE':
        editorStatus.classList.add('status-ok');
        statusText.textContent = `تم تنفيذ الحذف على جدول "${lastAction.tableName}"`;
        break;
      case 'ERROR':
        editorStatus.classList.add('status-warn');
        statusText.textContent = lastAction.message;
        break;
      default:
        statusText.textContent = 'تم تحديث العرض الصوري';
    }
  }

  function processEditorInput() {
    const code = sqlEditor.value;
    syntaxHighlight.innerHTML = highlightSQL(code);
    updateLineNumbers();
    const state = window.SQLEngine.evaluateSQL(code);
    lastEvaluatedState = state;
    renderTables(state);
    renderErrorOverlay(code, state.errors);
    updateGhostOverlay(code);
  }

  // Stop auto-demo cleanly
  function stopAutoDemo() {
    if (demoTimer) {
      clearTimeout(demoTimer);
      demoTimer = null;
    }
    isDemoRunning = false;
    btnAutoDemo.classList.remove('running');
    btnAutoDemo.innerHTML = `<span class="material-symbols-rounded btn-icon">play_arrow</span><span>عرض تلقائي</span>`;
  }

  // Step-by-step live typing demo showing Create Table -> Col by Col -> Insert -> Select
  function startAutoDemo() {
    if (isDemoRunning) {
      stopAutoDemo();
      return;
    }

    isDemoRunning = true;
    btnAutoDemo.classList.add('running');
    btnAutoDemo.innerHTML = `<span class="material-symbols-rounded btn-icon">stop</span><span>إيقاف العرض</span>`;
    prevSnapshot.clear();

    const stages = [
      { text: 'CREATE DATABASE university_db;\nUSE university_db;\n\n', pause: 650 },
      { text: 'CREATE TABLE departments (\n', pause: 450 },
      { text: '  id INT PRIMARY KEY AUTO_INCREMENT,\n', pause: 550 },
      { text: '  dept_name VARCHAR(50) NOT NULL\n);\n\n', pause: 600 },
      { text: 'CREATE TABLE students (\n', pause: 450 },
      { text: '  id INT PRIMARY KEY AUTO_INCREMENT,\n', pause: 550 },
      { text: '  name VARCHAR(50) NOT NULL,\n', pause: 550 },
      { text: '  dept_id INT REFERENCES departments(id),\n', pause: 850 },
      { text: '  grade INT DEFAULT 0\n);\n\n', pause: 600 },
      { text: "INSERT INTO departments (dept_name) VALUES ('علوم الحاسوب'), ('الذكاء الاصطناعي');\n", pause: 700 },
      { text: "INSERT INTO students (name, dept_id, grade) VALUES ('أحمد علي', 1, 95), ('سارة حسن', 2, 88), ('عمر خالد', 2, 92);\n\n", pause: 800 },
      { text: 'SELECT * FROM students WHERE grade >= 90;', pause: 400 }
    ];

    sqlEditor.value = '';
    processEditorInput();

    let stageIdx = 0;
    let charIdx = 0;
    let currentFull = '';

    function tick() {
      if (!isDemoRunning) return;
      if (stageIdx >= stages.length) {
        stopAutoDemo();
        return;
      }

      const stage = stages[stageIdx];
      if (charIdx < stage.text.length) {
        // Type 2 chars per tick for snappy, smooth feel
        const chunk = stage.text.slice(charIdx, charIdx + 2);
        currentFull += chunk;
        charIdx += chunk.length;
        sqlEditor.value = currentFull;
        sqlEditor.scrollTop = sqlEditor.scrollHeight;
        processEditorInput();
        syncScroll();
        demoTimer = setTimeout(tick, 22);
      } else {
        stageIdx++;
        charIdx = 0;
        demoTimer = setTimeout(tick, stage.pause);
      }
    }

    tick();
  }

  // Event Listeners
  sqlEditor.addEventListener('input', () => {
    if (isDemoRunning) stopAutoDemo();
    processEditorInput();
  });

  sqlEditor.addEventListener('scroll', syncScroll);

  sqlEditor.addEventListener('click', () => updateGhostOverlay(sqlEditor.value));
  sqlEditor.addEventListener('keyup', (e) => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
      updateGhostOverlay(sqlEditor.value);
    }
  });

  sqlEditor.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      if (currentSuggestion) {
        const start = sqlEditor.selectionStart;
        const end = sqlEditor.selectionEnd;
        const inserted = currentSuggestion;
        sqlEditor.value =
          sqlEditor.value.substring(0, start) + inserted + sqlEditor.value.substring(end);
        sqlEditor.selectionStart = sqlEditor.selectionEnd = start + inserted.length;
        currentSuggestion = '';
        processEditorInput();
        syncScroll();
        return;
      }

      const start = sqlEditor.selectionStart;
      const end = sqlEditor.selectionEnd;
      sqlEditor.value =
        sqlEditor.value.substring(0, start) + '  ' + sqlEditor.value.substring(end);
      sqlEditor.selectionStart = sqlEditor.selectionEnd = start + 2;
      processEditorInput();
    } else if (e.key === 'Escape' && currentSuggestion) {
      currentSuggestion = '';
      ghostHighlight.innerHTML = '';
      tabHint.classList.add('hidden');
    }
  });

  btnAutoDemo.addEventListener('click', startAutoDemo);
  btnEmptyDemo.addEventListener('click', startAutoDemo);

  btnEmptySample.addEventListener('click', () => {
    stopAutoDemo();
    prevSnapshot.clear();
    sqlEditor.value = PRESETS.students;
    processEditorInput();
  });

  btnClear.addEventListener('click', () => {
    stopAutoDemo();
    prevSnapshot.clear();
    sqlEditor.value = '';
    processEditorInput();
    sqlEditor.focus();
  });

  // Dropdown toggle
  btnLoadPreset.addEventListener('click', (e) => {
    e.stopPropagation();
    btnLoadPreset.parentElement.classList.toggle('open');
  });

  document.addEventListener('click', () => {
    btnLoadPreset.parentElement.classList.remove('open');
  });

  presetMenu.querySelectorAll('.dropdown-item').forEach((item) => {
    item.addEventListener('click', () => {
      const key = item.getAttribute('data-preset');
      if (PRESETS[key]) {
        stopAutoDemo();
        prevSnapshot.clear();
        sqlEditor.value = PRESETS[key];
        processEditorInput();
      }
    });
  });

  // Quick snippets
  document.querySelectorAll('.snippet-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopAutoDemo();
      const key = btn.getAttribute('data-snippet');
      if (SNIPPETS[key]) {
        const needsNewline = sqlEditor.value && !sqlEditor.value.endsWith('\n');
        sqlEditor.value += (needsNewline ? '\n' : '') + SNIPPETS[key].trimStart();
        sqlEditor.focus();
        sqlEditor.scrollTop = sqlEditor.scrollHeight;
        processEditorInput();
        syncScroll();
      }
    });
  });

  // Theme Management (Dark / Light SQL Studio)
  function applyTheme(theme) {
    const isLight = theme === 'light';
    if (isLight) {
      document.documentElement.setAttribute('data-theme', 'light');
      themeIcon.textContent = 'dark_mode';
      btnThemeToggle.title = 'التبديل إلى الوضع الداكن';
    } else {
      document.documentElement.removeAttribute('data-theme');
      themeIcon.textContent = 'light_mode';
      btnThemeToggle.title = 'التبديل إلى الوضع الفاتح';
    }
    try {
      localStorage.setItem('sql-studio-theme', theme);
    } catch {}
  }

  const savedTheme = (() => {
    try {
      return localStorage.getItem('sql-studio-theme') || 'dark';
    } catch {
      return 'dark';
    }
  })();
  applyTheme(savedTheme);

  btnThemeToggle.addEventListener('click', () => {
    const isCurrentlyLight = document.documentElement.getAttribute('data-theme') === 'light';
    applyTheme(isCurrentlyLight ? 'dark' : 'light');
  });

  // Load preset from URL query (?preset=students) if navigated from Home page
  const urlParams = new URLSearchParams(window.location.search);
  const initialPreset = urlParams.get('preset');
  if (initialPreset && PRESETS[initialPreset]) {
    sqlEditor.value = PRESETS[initialPreset];
  }

  // Initial render
  processEditorInput();
})();

