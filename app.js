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
  const btnToggleResults = document.getElementById('btnToggleResults');
  const selectResultCard = document.getElementById('selectResultCard');
  const selectResultTitle = document.getElementById('selectResultTitle');
  const selectResultCount = document.getElementById('selectResultCount');
  const selectResultTable = document.getElementById('selectResultTable');
  const editorStatus = document.getElementById('editorStatus');
  const statusText = document.getElementById('statusText');
  const tabHint = document.getElementById('tabHint');

  const btnAutoDemo = document.getElementById('btnAutoDemo');
  const btnEmptyDemo = document.getElementById('btnEmptyDemo');
  const btnEmptyOracleLab = document.getElementById('btnEmptyOracleLab');
  const btnEmptySample = document.getElementById('btnEmptySample');
  const btnLoadPreset = document.getElementById('btnLoadPreset');
  const presetMenu = document.getElementById('presetMenu');
  const btnSaveScript = document.getElementById('btnSaveScript');
  const savedDropdown = document.getElementById('savedDropdown');
  const btnSavedScripts = document.getElementById('btnSavedScripts');
  const savedMenu = document.getElementById('savedMenu');
  const savedCountBadge = document.getElementById('savedCountBadge');
  const btnSaveAsNew = document.getElementById('btnSaveAsNew');
  const savedSearchInput = document.getElementById('savedSearchInput');
  const savedList = document.getElementById('savedList');
  const btnImportSql = document.getElementById('btnImportSql');
  const btnExportSql = document.getElementById('btnExportSql');
  const sqlFileInput = document.getElementById('sqlFileInput');
  const activeScriptBadge = document.getElementById('activeScriptBadge');
  const autosaveHint = document.getElementById('autosaveHint');
  const saveScriptModal = document.getElementById('saveScriptModal');
  const saveScriptForm = document.getElementById('saveScriptForm');
  const saveScriptNameInput = document.getElementById('saveScriptNameInput');
  const btnCloseSaveModal = document.getElementById('btnCloseSaveModal');
  const btnCancelSaveModal = document.getElementById('btnCancelSaveModal');
  const btnClear = document.getElementById('btnClear');
  const btnThemeToggle = document.getElementById('btnThemeToggle');
  const themeIcon = document.getElementById('themeIcon');
  const editorTabsList = document.getElementById('editorTabsList');
  const btnNewQueryTab = document.getElementById('btnNewQueryTab');
  const btnNewSchemaTab = document.getElementById('btnNewSchemaTab');
  const editorWrapper = sqlEditor && sqlEditor.closest ? sqlEditor.closest('.editor-wrapper') : null;

  const STORAGE_SAVED_KEY = 'sql-studio-saved-scripts';
  const STORAGE_DRAFT_KEY = 'sql-studio-draft';
  const STORAGE_TABS_KEY = 'sql-studio-tabs-v1';

  const SCHEMA_PLACEHOLDER = sqlEditor ? sqlEditor.placeholder : '';
  const QUERY_PLACEHOLDER = [
    '-- ملف استعلامات: يعمل على كل القواعد المفتوحة في تبويبات البناء!',
    '-- مثال:',
    'USE oracle_lab;',
    'SELECT ename, job, sal FROM emp WHERE sal >= 1500 ORDER BY sal DESC;',
    '-- أو الاستعلام مباشرة عبر اسم القاعدة: SELECT * FROM oracle_lab.dept;'
  ].join('\n');

  const PRESET_LABELS = {
    oracleLab: 'Oracle Lab',
    oracleDept: 'جدول DEPT',
    oracleEmp: 'جدول EMP',
    oracleSalgrade: 'جدول SALGRADE',
    oracleItem: 'جدول ITEM',
    university: 'قاعدة الجامعة',
    students: 'جدول الطلاب',
    products: 'متجر المنتجات',
    emptyTable: 'بداية فارغة'
  };

  // Track previously rendered databases/tables/columns/rows so only new items animate
  let prevSnapshot = new Map();
  let prevDbKeys = new Set();
  let lastVisualSig = '';
  let demoTimer = null;
  let isDemoRunning = false;
  let currentSuggestion = '';
  let activeSavedId = null;
  let draftSaveTimer = null;
  let statusBannerTimer = null;
  let forceShowResultTable = false;
  let lastEvaluatedState = { databases: [], activeDbName: null, tables: [], activeSelect: null, lastAction: null, preludeErrors: [] };

  let tabSeq = 1;
  let workspaceTabs = [];
  let activeTabId = '';
  let renamingTabId = null;

  function makeTabId() {
    return `tab_${Date.now().toString(36)}_${(tabSeq++).toString(36)}`;
  }

  function getActiveTab() {
    if (workspaceTabs.length === 0) return null;
    return workspaceTabs.find((t) => t.id === activeTabId) || workspaceTabs[0];
  }

  function detectTabRole(code) {
    const stripped = (code || '')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/--[^\r\n]*/g, ' ');
    if (/\b(?:CREATE\s+(?:DATABASE|SCHEMA|TABLE)|ALTER\s+TABLE|DROP\s+(?:DATABASE|SCHEMA|TABLE)|TRUNCATE\s+TABLE|INSERT\s+INTO)\b/i.test(stripped)) {
      return 'schema';
    }
    if (/\b(?:SELECT|DESC|DESCRIBE)\b/i.test(stripped)) {
      return 'query';
    }
    return 'schema';
  }

  function isGenericTabName(name) {
    if (!name) return true;
    return /^(?:البناء الأساسي|استعلامات \d+|قاعدة جديدة \d+|ملف SQL \d+|عرض تلقائي)$/.test(name.trim());
  }

  function nextDefaultTabName(role) {
    const prefix = role === 'query' ? 'استعلامات' : 'قاعدة جديدة';
    let num = 1;
    const used = new Set(workspaceTabs.map((t) => t.name));
    while (used.has(`${prefix} ${num}`)) num++;
    return `${prefix} ${num}`;
  }

  function suggestTabName(code, role) {
    if (role === 'query') {
      const fromMatch = (code || '').match(/\bFROM\s+([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)/i);
      if (fromMatch) {
        const cleanTbl = fromMatch[1].replace(/[`"\[\]]/g, '');
        return `استعلام ${cleanTbl}`;
      }
      return nextDefaultTabName('query');
    }
    const dbMatch = (code || '').match(/\bCREATE\s+DATABASE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
    if (dbMatch) return dbMatch[1].replace(/^[`"[]|[`"\]]$/g, '');
    const tblMatch = (code || '').match(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
    if (tblMatch) return tblMatch[1].replace(/^[`"[]|[`"\]]$/g, '');
    return nextDefaultTabName('schema');
  }

  function updateEditorPlaceholder() {
    const active = getActiveTab();
    if (!sqlEditor || !active) return;
    sqlEditor.placeholder = active.role === 'query' ? QUERY_PLACEHOLDER : SCHEMA_PLACEHOLDER;
  }

  function getPreludeScriptsForTab(targetTab) {
    const result = [];
    for (const tab of workspaceTabs) {
      if (!targetTab || tab.id === targetTab.id) continue;
      if (tab.role !== 'schema') continue;
      if (!tab.code || !tab.code.trim()) continue;
      result.push({ id: tab.id, name: tab.name, code: tab.code });
    }
    return result;
  }

  function renderTabsBar(preludeErrors) {
    if (!editorTabsList) return;
    const errMap = new Map();
    if (Array.isArray(preludeErrors)) {
      preludeErrors.forEach((pe) => {
        if (pe && pe.id && Array.isArray(pe.errors) && pe.errors.length > 0) {
          errMap.set(pe.id, pe.errors);
        }
      });
    }

    editorTabsList.innerHTML = '';
    workspaceTabs.forEach((tab) => {
      const isActive = tab.id === activeTabId;
      const isQuery = tab.role === 'query';
      const tabEl = document.createElement('div');
      tabEl.className = 'editor-tab' + (isActive ? ' active' : '') + (isQuery ? ' is-query' : ' is-schema');
      tabEl.setAttribute('role', 'tab');
      tabEl.setAttribute('aria-selected', isActive ? 'true' : 'false');

      const roleBtn = document.createElement('button');
      roleBtn.type = 'button';
      roleBtn.className = `tab-role-btn ${tab.role}`;
      roleBtn.innerHTML = isQuery
        ? '<span class="material-symbols-rounded">search</span><span>استعلام</span>'
        : '<span class="material-symbols-rounded">database</span><span>بناء</span>';
      roleBtn.title = isQuery
        ? 'ملف استعلامات فقط (يقرأ كل القواعد المفتوحة) — اضغط للتحويل إلى ملف بناء'
        : 'ملف بناء مشترك (قواعد وجداول متاحة لكل التبويبات) — اضغط للتحويل إلى ملف استعلامات';
      roleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        tab.role = tab.role === 'query' ? 'schema' : 'query';
        if (tab.id === activeTabId) {
          updateEditorPlaceholder();
        }
        processEditorInput();
        writeDraftNow();
        showTemporaryStatus(
          tab.role === 'query'
            ? `تم تحويل «${tab.name}» إلى ملف استعلامات فقط`
            : `تم تحويل «${tab.name}» إلى ملف بناء مشترك`,
          'status-ok'
        );
      });
      tabEl.appendChild(roleBtn);

      if (renamingTabId === tab.id) {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'tab-rename-input';
        input.maxLength = 60;
        input.value = tab.name;
        const commitRename = () => {
          const nextName = input.value.trim();
          if (nextName) tab.name = nextName;
          renamingTabId = null;
          renderTabsBar(lastEvaluatedState.preludeErrors);
          writeDraftNow();
        };
        input.addEventListener('click', (e) => e.stopPropagation());
        input.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            commitRename();
            sqlEditor.focus();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            renamingTabId = null;
            renderTabsBar(lastEvaluatedState.preludeErrors);
            sqlEditor.focus();
          }
        });
        input.addEventListener('blur', commitRename);
        tabEl.appendChild(input);
        setTimeout(() => {
          input.focus();
          input.select();
        }, 10);
      } else {
        const label = document.createElement('span');
        label.className = 'tab-name-label';
        label.textContent = tab.name;
        label.title = `${tab.name} (انقر مرتين لإعادة التسمية)`;
        label.addEventListener('dblclick', (e) => {
          e.stopPropagation();
          renamingTabId = tab.id;
          renderTabsBar(lastEvaluatedState.preludeErrors);
        });
        tabEl.appendChild(label);
      }

      const bgErrs = errMap.get(tab.id);
      if (bgErrs && bgErrs.length > 0) {
        const dot = document.createElement('span');
        dot.className = 'tab-err-dot';
        dot.title = `خطأ في هذا الملف: ${bgErrs[0].message}`;
        tabEl.appendChild(dot);
      }

      if (workspaceTabs.length > 1) {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'tab-close-btn';
        closeBtn.title = 'إغلاق الملف';
        closeBtn.setAttribute('aria-label', `إغلاق ${tab.name}`);
        closeBtn.innerHTML = '<span class="material-symbols-rounded">close</span>';
        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeTab(tab.id);
        });
        tabEl.appendChild(closeBtn);
      }

      tabEl.addEventListener('click', () => {
        if (renamingTabId && renamingTabId !== tab.id) {
          renamingTabId = null;
        }
        switchToTab(tab.id);
      });

      editorTabsList.appendChild(tabEl);
    });

    const activeEl = editorTabsList.querySelector('.editor-tab.active');
    if (activeEl && activeEl.scrollIntoView) {
      activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function switchToTab(tabId) {
    if (activeTabId === tabId) return;
    const current = getActiveTab();
    if (current) {
      current.code = sqlEditor.value;
      current.savedId = activeSavedId;
    }
    const next = workspaceTabs.find((t) => t.id === tabId);
    if (!next) return;
    stopAutoDemo();
    activeTabId = next.id;
    activeSavedId = next.savedId || null;
    forceShowResultTable = false;
    sqlEditor.value = next.code || '';
    updateEditorPlaceholder();
    sqlEditor.scrollTop = 0;
    sqlEditor.scrollLeft = 0;
    processEditorInput();
    syncScroll();
    writeDraftNow();
    renderSavedScriptsList();
    sqlEditor.focus();
  }

  function createNewTab(role, opts) {
    const options = opts || {};
    const current = getActiveTab();
    if (current) {
      current.code = sqlEditor.value;
      current.savedId = activeSavedId;
    }
    const tabRole = role === 'query' ? 'query' : 'schema';
    const newTab = {
      id: makeTabId(),
      name: options.name || nextDefaultTabName(tabRole),
      code: typeof options.code === 'string' ? options.code : '',
      role: tabRole,
      savedId: options.savedId || null
    };
    workspaceTabs.push(newTab);
    if (options.activate !== false) {
      activeTabId = newTab.id;
      activeSavedId = newTab.savedId;
      forceShowResultTable = false;
      sqlEditor.value = newTab.code;
      updateEditorPlaceholder();
      sqlEditor.scrollTop = 0;
      sqlEditor.scrollLeft = 0;
      processEditorInput();
      syncScroll();
      writeDraftNow();
      renderSavedScriptsList();
      sqlEditor.focus();
    } else {
      renderTabsBar(lastEvaluatedState.preludeErrors);
      writeDraftNow();
    }
    return newTab;
  }

  function closeTab(tabId) {
    if (workspaceTabs.length <= 1) return;
    const idx = workspaceTabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const current = getActiveTab();
    if (current && current.id !== tabId) {
      current.code = sqlEditor.value;
      current.savedId = activeSavedId;
    }
    workspaceTabs.splice(idx, 1);
    if (activeTabId === tabId) {
      const next = workspaceTabs[Math.min(idx, workspaceTabs.length - 1)];
      activeTabId = next.id;
      activeSavedId = next.savedId || null;
      forceShowResultTable = false;
      sqlEditor.value = next.code || '';
      updateEditorPlaceholder();
    }
    processEditorInput();
    syncScroll();
    writeDraftNow();
    renderSavedScriptsList();
    sqlEditor.focus();
  }

  function openScriptInWorkspace(opts) {
    const { code, name, role, savedId, forceNewTab, reuseGenericEmpty } = opts;
    const targetRole = role === 'query' ? 'query' : 'schema';
    const current = getActiveTab();
    const isCurrentEmpty = current && !sqlEditor.value.trim() && !activeSavedId;

    if (savedId) {
      const existingSaved = workspaceTabs.find((t) => t.savedId === savedId);
      if (existingSaved) {
        existingSaved.code = code;
        existingSaved.name = name || existingSaved.name;
        existingSaved.role = targetRole;
        if (existingSaved.id === activeTabId) {
          sqlEditor.value = code;
          activeSavedId = savedId;
          updateEditorPlaceholder();
          processEditorInput();
          writeDraftNow();
          renderSavedScriptsList();
        } else {
          switchToTab(existingSaved.id);
        }
        return;
      }
    }

    if (!forceNewTab && isCurrentEmpty && (reuseGenericEmpty || current.role === targetRole || isGenericTabName(current.name))) {
      current.name = name || suggestTabName(code, targetRole);
      current.code = code;
      current.role = targetRole;
      current.savedId = savedId || null;
      activeSavedId = current.savedId;
      forceShowResultTable = false;
      sqlEditor.value = code;
      updateEditorPlaceholder();
      processEditorInput();
      syncScroll();
      writeDraftNow();
      renderSavedScriptsList();
      sqlEditor.focus();
      return;
    }

    createNewTab(targetRole, {
      name: name || suggestTabName(code, targetRole),
      code,
      savedId: savedId || null
    });
  }

  function resetVisualState() {
    prevSnapshot.clear();
    prevDbKeys.clear();
    lastVisualSig = '';
    tablesGrid.innerHTML = '';
  }

  const ORACLE_LAB_BLOCKS = {
    dept: {
      ddl: `CREATE TABLE dept (
  deptno NUMBER(2) PRIMARY KEY,
  dname VARCHAR2(14) NOT NULL,
  loc VARCHAR2(13)
);`,
      dml: `INSERT INTO dept (deptno, dname, loc) VALUES
  (10, 'ACCOUNTING', 'NEW YORK'),
  (20, 'RESEARCH', 'DALLAS'),
  (30, 'SALES', 'CHICAGO'),
  (40, 'OPERATIONS', 'BOSTON');`
    },
    emp: {
      ddl: `CREATE TABLE emp (
  empno NUMBER(4) PRIMARY KEY,
  ename VARCHAR2(10) NOT NULL,
  job VARCHAR2(9),
  mgr NUMBER(4),
  hiredate DATE,
  sal NUMBER(7,2),
  comm NUMBER(7,2),
  deptno NUMBER(2) REFERENCES dept(deptno),
  CONSTRAINT emp_mgr_fk FOREIGN KEY (mgr) REFERENCES emp(empno)
);`,
      dml: `INSERT INTO emp (empno, ename, job, mgr, hiredate, sal, comm, deptno) VALUES
  (7839, 'KING', 'PRESIDENT', NULL, '17-11-1981', 5000, NULL, 10),
  (7566, 'JONES', 'MANAGER', 7839, '02-04-1981', 2975, NULL, 20),
  (7698, 'BLAKE', 'MANAGER', 7839, '01-05-1981', 2850, NULL, 30),
  (7782, 'CLARK', 'MANAGER', 7839, '09-06-1981', 2450, NULL, 10),
  (7788, 'SCOTT', 'ANALYST', 7566, '19-04-1987', 3000, NULL, 20),
  (7902, 'FORD', 'ANALYST', 7566, '03-12-1981', 3000, NULL, 20),
  (7369, 'SMITH', 'CLERK', 7902, '17-12-1980', 800, NULL, 20),
  (7499, 'ALLEN', 'SALESMAN', 7698, '20-02-1981', 1600, 300, 30),
  (7521, 'WARD', 'SALESMAN', 7698, '22-02-1981', 1250, 500, 30),
  (7654, 'MARTIN', 'SALESMAN', 7698, '28-09-1981', 1250, 1400, 30),
  (7844, 'TURNER', 'SALESMAN', 7698, '08-09-1981', 1500, 0, 30),
  (7876, 'ADAMS', 'CLERK', 7788, '23-05-1987', 1100, NULL, 20),
  (7900, 'JAMES', 'CLERK', 7698, '03-12-1981', 950, NULL, 30),
  (7934, 'MILLER', 'CLERK', 7782, '23-01-1982', 1300, NULL, 10);`
    },
    salgrade: {
      ddl: `CREATE TABLE salgrade (
  grade NUMBER PRIMARY KEY,
  losal NUMBER,
  hisal NUMBER
);`,
      dml: `INSERT INTO salgrade (grade, losal, hisal) VALUES
  (1, 700, 1200),
  (2, 1201, 1400),
  (3, 1401, 2000),
  (4, 2001, 3000),
  (5, 3001, 9999);`
    },
    item: {
      ddl: `CREATE TABLE item (
  order_id NUMBER,
  item_id NUMBER,
  product_id NUMBER,
  actual_price NUMBER(7,2),
  quantity NUMBER,
  total NUMBER(9,2)
);`,
      dml: `INSERT INTO item (order_id, item_id, product_id, actual_price, quantity, total) VALUES
  (603, 1, 100860, 32, 7, 224),
  (604, 1, 100890, 58, 3, 174),
  (604, 2, 100861, 42, 2, 84),
  (604, 3, 100860, 32, 12, 384),
  (605, 1, 100861, 45, 100, 4500),
  (605, 2, 100870, 2.8, 500, 1400),
  (605, 3, 100890, 58, 5, 290),
  (605, 4, 101860, 24, 50, 1200),
  (605, 5, 101863, 9.5, 100, 950),
  (605, 6, 102130, 3.4, 10, 34),
  (606, 1, 102130, 3.4, 1, 3.4),
  (616, 1, 102130, 3.4, 10, 34),
  (617, 1, 100861, 45, 100, 4500),
  (617, 2, 100870, 2.8, 500, 1400);`
    }
  };

  function buildOracleLabPreset(headerComment, keys, tail) {
    const ddlPart = keys.map((k) => ORACLE_LAB_BLOCKS[k].ddl).join('\n\n');
    const dmlPart = keys.map((k) => ORACLE_LAB_BLOCKS[k].dml).join('\n\n');
    return `${headerComment}\nCREATE DATABASE oracle_lab;\nUSE oracle_lab;\n\n${ddlPart}\n\n${dmlPart}\n\n${tail}`;
  }

  const PRESETS = {
    oracleLab: buildOracleLabPreset(
      '-- قاعدة Oracle Lab الكاملة (EMP, DEPT, SALGRADE, ITEM)',
      ['dept', 'emp', 'salgrade', 'item'],
      '-- جرب أي استعلام هنا:\nSELECT ename, job, sal, deptno FROM emp WHERE sal >= 1500 ORDER BY sal DESC;'
    ),
    oracleDept: buildOracleLabPreset(
      '-- جدول الإدارات (DEPT) من الملزمة العملية',
      ['dept'],
      '-- افتح «+ ملف استعلامات» أو اكتب استعلامك هنا:\n-- SELECT * FROM dept;'
    ),
    oracleEmp: buildOracleLabPreset(
      '-- جدول الموظفين (EMP) من الملزمة العملية',
      ['emp'],
      '-- افتح «+ ملف استعلامات» أو اكتب استعلامك هنا:\n-- SELECT ename, job, sal, deptno FROM emp ORDER BY sal DESC;'
    ),
    oracleSalgrade: buildOracleLabPreset(
      '-- جدول درجات الرواتب (SALGRADE) من الملزمة العملية',
      ['salgrade'],
      '-- افتح «+ ملف استعلامات» أو اكتب استعلامك هنا:\n-- SELECT * FROM salgrade;'
    ),
    oracleItem: buildOracleLabPreset(
      '-- جدول عناصر الطلبات (ITEM) من الملزمة العملية',
      ['item'],
      '-- افتح «+ ملف استعلامات» أو اكتب استعلامك هنا:\n-- SELECT * FROM item WHERE quantity >= 100;'
    ),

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
    'COUNT(*)', 'COUNT(', 'SUM(', 'AVG(', 'MIN(', 'MAX(', 'STDDEV(', 'VARIANCE(',
    // String Functions
    'CONCAT(', 'UPPER(', 'LOWER(', 'INITCAP(', 'LENGTH(', 'CHAR_LENGTH(', 'SUBSTRING(', 'SUBSTR(',
    'TRIM(', 'LTRIM(', 'RTRIM(', 'REPLACE(', 'LEFT(', 'RIGHT(', 'REVERSE(', 'INSTR(', 'LPAD(', 'RPAD(',
    // Math / Numeric Functions
    'ROUND(', 'TRUNC(', 'CEIL(', 'CEILING(', 'FLOOR(', 'ABS(', 'MOD(', 'POWER(', 'POW(', 'SQRT(', 'RAND()', 'TRUNCATE(', 'SIGN(',
    // Date & Time Functions
    'SYSDATE', 'NOW()', 'CURRENT_DATE', 'CURRENT_TIME', 'CURRENT_TIMESTAMP', 'CURDATE()', 'CURTIME()',
    'LOCALTIME', 'LOCALTIMESTAMP', 'UTC_DATE()', 'UTC_TIME()', 'UTC_TIMESTAMP()',
    'MONTHS_BETWEEN(', 'ADD_MONTHS(', 'NEXT_DAY(', 'LAST_DAY(',
    'TO_CHAR(', 'TO_DATE(', 'TO_NUMBER(',
    'GETDATE()', 'UNIX_TIMESTAMP(', 'FROM_UNIXTIME(', 'STR_TO_DATE(',
    'DATE(', 'DATETIME(', 'TIMESTAMP(', 'TIME(', 'YEAR(', 'MONTH(', 'DAY(', 'HOUR(', 'MINUTE(', 'SECOND(',
    'DATEDIFF(', 'TIMEDIFF(', 'TIMESTAMPDIFF(', 'TIMESTAMPADD(', 'DATE_ADD(', 'DATE_SUB(', 'DATE_FORMAT(', 'EXTRACT(',
    // Conditional / Null / Conversion
    'COALESCE(', 'IFNULL(', 'ISNULL(', 'NVL(', 'NVL2(', 'DECODE(', 'NULLIF(', 'IF(', 'IIF(', 'CASE WHEN ', 'CAST(', 'CONVERT(', 'UUID()',
    // Window Functions
    'ROW_NUMBER() OVER (', 'RANK() OVER (', 'DENSE_RANK() OVER (', 'LAG(', 'LEAD(', 'FIRST_VALUE(', 'LAST_VALUE('
  ];

  const SQL_KEYWORD_RE = /^(?:CREATE|DATABASE|USE|TABLE|IF|NOT|EXISTS|ALTER|ADD|DROP|COLUMN|MODIFY|CHANGE|RENAME|TO|TRUNCATE|DESC|DESCRIBE|COMMIT|ROLLBACK|SAVEPOINT|INSERT|INTO|VALUES|SELECT|FROM|WHERE|AND|OR|IN|LIKE|IS|BETWEEN|ANY|SOME|ALL|ORDER|BY|ASC|DESC|LIMIT|UPDATE|SET|DELETE|AS|CASE|WHEN|THEN|ELSE|END|OVER|PARTITION|GROUP|HAVING|DISTINCT|JOIN|LEFT|RIGHT|INNER|OUTER|CROSS|ON|WITH|WITHOUT|TIME|ZONE|PRECISION|CHARACTER|VARYING|NATIONAL|DUAL)$/i;
  const SQL_CONSTRAINT_RE = /^(?:PRIMARY|FOREIGN|KEY|NULL|UNIQUE|AUTO_INCREMENT|AUTOINCREMENT|DEFAULT|REFERENCES|CONSTRAINT|CASCADE|RESTRICT|CHECK|SERIAL|BIGSERIAL|SMALLSERIAL|UNSIGNED|SIGNED|ZEROFILL|IDENTITY|COLLATE|COMMENT|GENERATED|ALWAYS)$/i;
  const SQL_TYPE_RE = /^(?:INT|INTEGER|BIGINT|SMALLINT|TINYINT|MEDIUMINT|INT2|INT4|INT8|NUMBER|VARCHAR|VARCHAR2|CHAR|NCHAR|NVARCHAR|NVARCHAR2|TEXT|TINYTEXT|MEDIUMTEXT|LONGTEXT|NTEXT|LONG|CLOB|NCLOB|STRING|DECIMAL|DEC|NUMERIC|FIXED|FLOAT|FLOAT4|FLOAT8|DOUBLE|REAL|MONEY|SMALLMONEY|BOOLEAN|BOOL|BIT|DATE|DATETIME|DATETIME2|SMALLDATETIME|DATETIMEOFFSET|TIMESTAMP|TIMESTAMPTZ|TIME|TIMETZ|YEAR|INTERVAL|JSON|JSONB|XML|BLOB|TINYBLOB|MEDIUMBLOB|LONGBLOB|BINARY|VARBINARY|BYTEA|ENUM|SET|UUID|UNIQUEIDENTIFIER|INET|CIDR|MACADDR|GEOMETRY|POINT|POLYGON)$/i;
  const SQL_FUNCTION_NAMES_RE = /^(?:COUNT|SUM|AVG|MIN|MAX|STDDEV|VARIANCE|CONCAT|UPPER|UCASE|LOWER|LCASE|INITCAP|LENGTH|CHAR_LENGTH|LEN|SUBSTRING|SUBSTR|TRIM|LTRIM|RTRIM|REPLACE|LEFT|RIGHT|REVERSE|INSTR|LPAD|RPAD|ROUND|TRUNC|CEIL|CEILING|FLOOR|ABS|MOD|POWER|POW|SQRT|RAND|TRUNCATE|SIGN|NOW|SYSDATE|CURRENT_DATE|CURRENT_TIME|CURRENT_TIMESTAMP|CURDATE|CURTIME|LOCALTIME|LOCALTIMESTAMP|UTC_DATE|UTC_TIME|UTC_TIMESTAMP|MONTHS_BETWEEN|ADD_MONTHS|NEXT_DAY|LAST_DAY|TO_CHAR|TO_DATE|TO_NUMBER|GETDATE|UNIX_TIMESTAMP|FROM_UNIXTIME|STR_TO_DATE|DATE|DATETIME|TIMESTAMP|TIME|YEAR|MONTH|DAY|HOUR|MINUTE|SECOND|DATEDIFF|TIMEDIFF|TIMESTAMPDIFF|TIMESTAMPADD|DATE_ADD|DATE_SUB|DATE_FORMAT|EXTRACT|COALESCE|IFNULL|ISNULL|NVL|NVL2|DECODE|NULLIF|IF|IIF|CAST|CONVERT|UUID|ROW_NUMBER|RANK|DENSE_RANK|LAG|LEAD|FIRST_VALUE|LAST_VALUE)$/i;
  const SQL_CALL_ONLY_AMBIGUOUS_RE = /^(?:DATE|TIME|YEAR|DATETIME|TIMESTAMP|LEFT|RIGHT|IF|CHAR)$/i;

  function highlightSQL(code) {
    const tokenRegex = /(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'])*'|"(?:\\.|[^"])*"|\b[A-Za-z_][A-Za-z0-9_]*\b|\b\d+(?:\.\d+)?\b|\|\||[=<>!]+|\*)/gi;

    let result = '';
    let lastIndex = 0;
    let match;

    while ((match = tokenRegex.exec(code)) !== null) {
      result += escapeHtml(code.slice(lastIndex, match.index));
      const tok = match[0];
      const afterTok = code.slice(tokenRegex.lastIndex);
      const parenArgMatch = afterTok.match(/^\s*\(([^)]*)\)/);
      const isFuncCall = Boolean(parenArgMatch);
      const isNumericTypePrecision = parenArgMatch ? /^\s*\d+(?:\s*,\s*\d+)?\s*$/.test(parenArgMatch[1]) : false;

      if (tok.startsWith('--') || tok.startsWith('/*')) {
        result += `<span class="tok-comment">${escapeHtml(tok)}</span>`;
      } else if (tok.startsWith("'") || tok.startsWith('"')) {
        result += `<span class="tok-str">${escapeHtml(tok)}</span>`;
      } else if (/^\d/.test(tok)) {
        result += `<span class="tok-num">${escapeHtml(tok)}</span>`;
      } else if (SQL_CONSTRAINT_RE.test(tok)) {
        result += `<span class="tok-constraint">${escapeHtml(tok)}</span>`;
      } else if (SQL_TYPE_RE.test(tok) && (!isFuncCall || !SQL_CALL_ONLY_AMBIGUOUS_RE.test(tok) || isNumericTypePrecision)) {
        result += `<span class="tok-type">${escapeHtml(tok)}</span>`;
      } else if (SQL_FUNCTION_NAMES_RE.test(tok) && (!SQL_CALL_ONLY_AMBIGUOUS_RE.test(tok) || isFuncCall)) {
        result += `<span class="tok-fn">${escapeHtml(tok)}</span>`;
      } else if (SQL_KEYWORD_RE.test(tok)) {
        result += `<span class="tok-kw">${escapeHtml(tok)}</span>`;
      } else if (/^(?:\|\||[=<>!*]+)$/.test(tok)) {
        result += `<span class="tok-op">${escapeHtml(tok)}</span>`;
      } else {
        result += escapeHtml(tok);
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
    'ON UPDATE CURRENT_TIMESTAMP',
    'REFERENCES ',
    'INT',
    'INTEGER',
    'BIGINT',
    'SMALLINT',
    'TINYINT',
    'MEDIUMINT',
    'VARCHAR(50)',
    'VARCHAR2(20)',
    'NUMBER(7,2)',
    'CHAR(10)',
    'NVARCHAR(50)',
    'TEXT',
    'MEDIUMTEXT',
    'LONGTEXT',
    'DECIMAL(10,2)',
    'NUMERIC(10,2)',
    'FLOAT',
    'DOUBLE',
    'BOOLEAN',
    'TIMESTAMP',
    'TIMESTAMPTZ',
    'DATETIME',
    'DATE',
    'TIME',
    'YEAR',
    'SERIAL',
    'JSON',
    'JSONB',
    'BLOB',
    'UUID',
    'ENUM(',
    'CHECK (',
    'VALUES (',
    'WHERE ',
    'ORDER BY ',
    'GROUP BY ',
    'HAVING ',
    'DISTINCT ',
    'DESC ',
    'RENAME ',
    'TRUNCATE TABLE ',
    'COMMIT;',
    'ROLLBACK;',
    'SAVEPOINT ',
    'UPDATE ',
    'DELETE FROM ',
    'ALTER TABLE ',
    'ADD COLUMN ',
    'MODIFY ',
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
        if (/^\s*(created_at|updated_at|timestamp)\s+$/i.test(currentLine)) return 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP';
        if (/\b(?:TIMESTAMP|DATETIME)\s+$/i.test(currentLine)) return 'DEFAULT CURRENT_TIMESTAMP';
        if (/\b(?:TIMESTAMP|DATETIME)\s+DEFAULT\s+$/i.test(currentLine)) return 'CURRENT_TIMESTAMP';
        if (/\bDATE\s+DEFAULT\s+$/i.test(currentLine)) return 'CURRENT_DATE';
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

  function getColumnBadgesHtml(col) {
    let badgesHtml = '';
    if (col.constraints.pk) badgesHtml += `<span class="attr-badge pk" title="PRIMARY KEY"><span class="material-symbols-rounded badge-ico">key</span> PK</span>`;
    if (col.constraints.autoIncrement) badgesHtml += `<span class="attr-badge" title="AUTO_INCREMENT"><span class="material-symbols-rounded badge-ico">exposure_plus_1</span> AI</span>`;
    if (col.constraints.notNull) badgesHtml += `<span class="attr-badge" title="NOT NULL"><span class="material-symbols-rounded badge-ico">emergency</span> NN</span>`;
    if (col.constraints.unique) badgesHtml += `<span class="attr-badge" title="UNIQUE"><span class="material-symbols-rounded badge-ico">fingerprint</span> UQ</span>`;
    if (col.constraints.defaultValue !== undefined) {
      const defDisplay = col.constraints.defaultValue === null
        ? 'NULL'
        : typeof col.constraints.defaultValue === 'boolean'
          ? (col.constraints.defaultValue ? 'TRUE' : 'FALSE')
          : String(col.constraints.defaultValue);
      badgesHtml += `<span class="attr-badge" title="DEFAULT"><span class="material-symbols-rounded badge-ico">push_pin</span> DEF: ${escapeHtml(defDisplay)}</span>`;
    }
    if (col.constraints.checkExpr) {
      badgesHtml += `<span class="attr-badge" title="CHECK (${escapeHtml(col.constraints.checkExpr)})"><span class="material-symbols-rounded badge-ico">verified</span> CK</span>`;
    }
    if (col.constraints.fk) {
      const fkText = typeof col.constraints.fk === 'string'
        ? col.constraints.fk
        : `${col.constraints.fk.table}.${col.constraints.fk.column}`;
      badgesHtml += `<span class="attr-badge fk" title="FOREIGN KEY"><span class="material-symbols-rounded badge-ico">link</span> FK → ${escapeHtml(fkText)}</span>`;
    }
    return badgesHtml;
  }

  function syncTableCardContents(card, table, db, prevColSet, prev, activeSelect) {
    const isSelectTarget =
      activeSelect &&
      activeSelect.tableName.toLowerCase() === table.name.toLowerCase() &&
      (!activeSelect.dbName || !db.isExplicit || activeSelect.dbName.toLowerCase() === db.name.toLowerCase());
    const selectAllCols =
      isSelectTarget && activeSelect.selectedColumns.includes('*');
    const selectedColSet = isSelectTarget && !selectAllCols
      ? new Set(activeSelect.selectedColumns.map((c) => c.toLowerCase()))
      : null;

    card.classList.toggle('building', table.status === 'building' || table.status === 'empty');
    card.classList.toggle('select-active', Boolean(isSelectTarget));

    let header = card.querySelector('.table-card-header');
    const statusMap = {
      empty: { label: 'جدول فارغ (بانتظار الأعمدة)', cls: 'empty-tbl' },
      building: { label: 'جاري تعريف الأعمدة...', cls: 'building' },
      ready: { label: 'جدول جاهز', cls: 'ready' }
    };
    const st = statusMap[table.status] || statusMap.ready;

    if (!header) {
      header = document.createElement('div');
      header.className = 'table-card-header';
      header.innerHTML = `
        <div class="table-identity">
          <div class="table-icon"><span class="material-symbols-rounded">table_chart</span></div>
          <span class="table-name"></span>
          <span class="table-status-pill"></span>
        </div>
        <div class="table-meta"></div>
      `;
      card.appendChild(header);
    }

    header.querySelector('.table-name').textContent = table.name;
    const statusPill = header.querySelector('.table-status-pill');
    statusPill.className = `table-status-pill ${st.cls}`;
    statusPill.textContent = st.label;
    header.querySelector('.table-meta').innerHTML = `
      <span>${table.columns.length} أعمدة</span>
      <span>•</span>
      <span>${table.rows.length} صفوف</span>
    `;

    let bp = card.querySelector('.empty-table-blueprint');
    let scrollWrap = card.querySelector('.visual-table-scroll');
    let noRows = card.querySelector('.no-rows-msg');

    if (table.columns.length === 0) {
      if (scrollWrap) scrollWrap.remove();
      if (noRows) noRows.remove();
      if (!bp) {
        bp = document.createElement('div');
        bp.className = 'empty-table-blueprint';
        card.appendChild(bp);
      }
      bp.innerHTML = `تم إنشاء جدول <strong>${escapeHtml(table.name)}</strong> فارغاً — أضف أول عمود داخل الأقواس <code>( ... )</code> ليظهر هنا فوراً.`;
      return;
    }

    if (bp) bp.remove();

    if (!scrollWrap) {
      scrollWrap = document.createElement('div');
      scrollWrap.className = 'visual-table-scroll';
      const tbl = document.createElement('table');
      tbl.className = 'visual-table';
      const thead = document.createElement('thead');
      thead.appendChild(document.createElement('tr'));
      tbl.appendChild(thead);
      tbl.appendChild(document.createElement('tbody'));
      scrollWrap.appendChild(tbl);
      card.appendChild(scrollWrap);
    }

    const tbl = scrollWrap.querySelector('.visual-table');
    const headRow = tbl.querySelector('thead tr');
    const existingThMap = new Map();
    Array.from(headRow.children).forEach((th) => {
      if (th.dataset.colKey) existingThMap.set(th.dataset.colKey, th);
    });

    const orderedThs = table.columns.map((col) => {
      const colKey = col.name.toLowerCase();
      let th = existingThMap.get(colKey);
      if (!th) {
        th = document.createElement('th');
        th.dataset.colKey = colKey;
        if (!prevColSet.has(colKey)) {
          th.classList.add('col-new');
          th.addEventListener('animationend', () => th.classList.remove('col-new'), { once: true });
        }
        th.innerHTML = `
          <div class="col-header-top">
            <span class="col-name"></span>
            <span class="col-type"></span>
          </div>
          <div class="col-badges"></div>
        `;
      }
      const isColSelected =
        isSelectTarget &&
        (selectAllCols || (selectedColSet && selectedColSet.has(colKey)));
      th.classList.toggle('col-selected', Boolean(isColSelected && !selectAllCols));

      const nameEl = th.querySelector('.col-name');
      if (nameEl.textContent !== col.name) nameEl.textContent = col.name;
      const typeEl = th.querySelector('.col-type');
      if (typeEl.textContent !== col.type) typeEl.textContent = col.type;

      const badgesEl = th.querySelector('.col-badges');
      const badgesHtml = getColumnBadgesHtml(col);
      if (badgesEl.innerHTML !== badgesHtml) badgesEl.innerHTML = badgesHtml;

      return th;
    });

    // Reconcile header cells in order without disturbing existing nodes
    orderedThs.forEach((th, idx) => {
      const cur = headRow.children[idx];
      if (cur !== th) {
        headRow.insertBefore(th, cur || null);
      }
    });
    while (headRow.children.length > orderedThs.length) {
      headRow.lastElementChild.remove();
    }

    const tbody = tbl.querySelector('tbody');
    const existingTrs = Array.from(tbody.children);

    table.rows.forEach((row, rIdx) => {
      let tr = existingTrs[rIdx];
      if (!tr) {
        tr = document.createElement('tr');
        if (rIdx >= prev.rowCount) {
          tr.classList.add('row-new');
          tr.addEventListener('animationend', () => tr.classList.remove('row-new'), { once: true });
        }
        tbody.appendChild(tr);
      }

      const isMatched = isSelectTarget && activeSelect.matchedRowIndices.has(rIdx);
      tr.classList.toggle('row-matched', Boolean(isSelectTarget && isMatched));
      tr.classList.toggle('row-dimmed', Boolean(isSelectTarget && !isMatched));

      const existingTds = Array.from(tr.children);
      table.columns.forEach((col, cIdx) => {
        let td = existingTds[cIdx];
        if (!td) {
          td = document.createElement('td');
          tr.appendChild(td);
        }
        const formatted = formatCellValue(row[col.name]);
        if (td.textContent !== formatted.text) td.textContent = formatted.text;
        td.classList.toggle('null-val', formatted.isNull);
        td.classList.toggle(
          'cell-selected',
          Boolean(
            isSelectTarget &&
            isMatched &&
            !selectAllCols &&
            selectedColSet &&
            selectedColSet.has(col.name.toLowerCase())
          )
        );
      });
      while (tr.children.length > table.columns.length) {
        tr.lastElementChild.remove();
      }
    });
    while (tbody.children.length > table.rows.length) {
      tbody.lastElementChild.remove();
    }

    if (table.rows.length === 0) {
      if (!noRows) {
        noRows = document.createElement('div');
        noRows.className = 'no-rows-msg';
        noRows.textContent = 'لا توجد صفوف بعد — استخدم INSERT INTO لإدراج البيانات';
        card.appendChild(noRows);
      }
    } else if (noRows) {
      noRows.remove();
    }
  }

  function buildTableCard(table, db, prevColSet, prev, activeSelect, isNewTable) {
    const card = document.createElement('article');
    card.className = isNewTable ? 'table-card table-new' : 'table-card';
    if (isNewTable) {
      card.addEventListener('animationend', () => card.classList.remove('table-new'), { once: true });
    }
    card.dataset.tableKey = table.name.toLowerCase();
    syncTableCardContents(card, table, db, prevColSet, prev, activeSelect);
    return card;
  }

  function drawStageArrows(stage, stageIndex) {
    const svg = stage.querySelector('.relations-svg');
    const relations = stage._relations || [];
    if (!svg) return;

    if (relations.length === 0) {
      if (svg._lastContent !== '') {
        svg._lastContent = '';
        svg.innerHTML = '';
      }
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

    const vb = `0 0 ${stageRect.width} ${stageRect.height}`;
    if (svg.getAttribute('viewBox') !== vb) {
      svg.setAttribute('viewBox', vb);
    }
    if (svg._lastContent !== svgContent) {
      svg._lastContent = svgContent;
      svg.innerHTML = svgContent;
    }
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

  function renderSelectResultCard(activeSelect) {
    if (!selectResultCard || !selectResultTable) return;
    if (!activeSelect || !activeSelect.resultColumns) {
      selectResultCard.classList.add('hidden');
      if (btnToggleResults) btnToggleResults.classList.add('hidden');
      return;
    }

    if (btnToggleResults) {
      if (activeSelect.needsResultTable) {
        btnToggleResults.classList.add('hidden');
      } else {
        btnToggleResults.classList.remove('hidden');
        btnToggleResults.textContent = forceShowResultTable ? 'إخفاء جدول النتائج' : 'عرض جدول النتائج';
      }
    }

    const shouldShow = activeSelect.needsResultTable || forceShowResultTable;
    if (!shouldShow) {
      selectResultCard.classList.add('hidden');
      return;
    }

    selectResultCard.classList.remove('hidden');
    const rows = activeSelect.resultRows || [];
    const cols = activeSelect.resultColumns || [];
    if (selectResultTitle) {
      selectResultTitle.textContent = activeSelect.isDescribe
        ? `بنية جدول ${activeSelect.tableName} (DESC)`
        : 'جدول نتائج الاستعلام';
    }
    if (selectResultCount) {
      selectResultCount.textContent = rows.length === 1 ? 'صف واحد' : `${rows.length} صفوف`;
    }

    let html = '<thead><tr>';
    cols.forEach((c) => {
      html += `<th><div class="col-header-top"><span class="col-name">${escapeHtml(c)}</span></div></th>`;
    });
    html += '</tr></thead><tbody>';

    if (rows.length === 0) {
      html += `<tr><td colspan="${Math.max(1, cols.length)}" class="select-result-empty">no rows selected — لا توجد صفوف مطابقة</td></tr>`;
    } else {
      rows.forEach((r) => {
        html += '<tr>';
        cols.forEach((c) => {
          const fmt = formatCellValue(r[c]);
          html += `<td${fmt.isNull ? ' class="null-val"' : ''}>${escapeHtml(fmt.text)}</td>`;
        });
        html += '</tr>';
      });
    }
    html += '</tbody>';
    selectResultTable.innerHTML = html;
  }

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

    if (databases.length === 0 && !(activeSelect && activeSelect.resultColumns)) {
      emptyState.classList.remove('hidden');
      tablesGrid.innerHTML = '';
      selectBanner.classList.add('hidden');
      renderSelectResultCard(null);
      prevSnapshot.clear();
      prevDbKeys.clear();
      lastVisualSig = '';
      updateStatus(lastAction, null, state.errors, state.preludeErrors);
      return;
    }

    emptyState.classList.add('hidden');

    if (activeSelect) {
      selectBanner.classList.remove('hidden');
      const count = activeSelect.isDescribe || activeSelect.isVirtual || activeSelect.needsResultTable
        ? (activeSelect.resultRows ? activeSelect.resultRows.length : 0)
        : activeSelect.matchedRowIndices.size;
      let msg = activeSelect.isDescribe
        ? `بنية جدول ${activeSelect.tableName}: ${count} ${count === 1 ? 'عمود' : 'أعمدة'}`
        : activeSelect.needsResultTable
          ? `نتائج الاستعلام: ${count} ${count === 1 ? 'صف' : 'صفوف'} مسترجعة`
          : `استعلام SELECT: تم إضاءة ${count} ${count === 1 ? 'صف مطابق' : 'صفوف مطابقة'} في جدول ${activeSelect.tableName}`;
      if (activeSelect.aggregates && activeSelect.aggregates.length > 0) {
        const aggSummary = activeSelect.aggregates
          .map((a) => `${a.label} = ${a.value === null ? 'NULL' : a.value}`)
          .join('  |  ');
        msg += `  —  [${aggSummary}]`;
      }
      selectBannerText.textContent = msg;
      selectQueryPreview.textContent = activeSelect.queryText;
      renderSelectResultCard(activeSelect);
    } else {
      selectBanner.classList.add('hidden');
      renderSelectResultCard(null);
    }

    const serializedSelect = activeSelect
      ? {
          tableName: activeSelect.tableName,
          dbName: activeSelect.dbName || null,
          selectedColumns: activeSelect.selectedColumns,
          matchedRowIndices: Array.from(activeSelect.matchedRowIndices),
          aggregates: activeSelect.aggregates
        }
      : null;
    const visualSig = JSON.stringify({ databases, activeSelect: serializedSelect });
    if (visualSig === lastVisualSig) {
      updateStatus(lastAction, activeSelect, state.errors, state.preludeErrors);
      return;
    }
    lastVisualSig = visualSig;

    const nextSnapshot = new Map();
    const nextDbKeys = new Set();
    const existingStageWrappers = new Map();
    Array.from(tablesGrid.children).forEach((el) => {
      if (el.dataset.stageKey) existingStageWrappers.set(el.dataset.stageKey, el);
    });

    const orderedWrappers = [];
    let spawnedAnimatedNode = false;

    databases.forEach((db) => {
      const stageKey = db.isExplicit ? `db:${db.name.toLowerCase()}` : 'implicit';
      const isNewDb = !prevDbKeys.has(stageKey);
      nextDbKeys.add(stageKey);

      let wrapper = existingStageWrappers.get(stageKey);
      let stage;

      if (!wrapper) {
        stage = document.createElement('div');
        stage.className = 'db-stage';
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'relations-svg');
        svg.setAttribute('aria-hidden', 'true');
        stage.appendChild(svg);

        if (db.isExplicit) {
          wrapper = document.createElement('section');
          wrapper.className = 'db-container' + (db.isActive ? ' active' : '') + (isNewDb ? ' db-new' : '');
          wrapper.dataset.stageKey = stageKey;
          wrapper.dataset.dbName = db.name.toLowerCase();
          if (isNewDb) {
            spawnedAnimatedNode = true;
            wrapper.addEventListener('animationend', () => wrapper.classList.remove('db-new'), { once: true });
          }

          const dbHeader = document.createElement('div');
          dbHeader.className = 'db-header';
          dbHeader.innerHTML = `
            <div class="db-identity">
              <div class="db-icon"><span class="material-symbols-rounded">database</span></div>
              <span class="db-name"></span>
              <span class="db-active-pill" style="display:none">نشطة (USE)</span>
            </div>
            <div class="db-meta"></div>
          `;
          wrapper.appendChild(dbHeader);
          wrapper.appendChild(stage);
        } else {
          wrapper = stage;
          wrapper.dataset.stageKey = stageKey;
        }
      } else {
        stage = db.isExplicit ? wrapper.querySelector('.db-stage') : wrapper;
        if (db.isExplicit) {
          wrapper.classList.toggle('active', Boolean(db.isActive));
        }
      }

      if (db.isExplicit) {
        const relCount = (db.relations || []).length;
        wrapper.querySelector('.db-name').textContent = db.name;
        wrapper.querySelector('.db-active-pill').style.display = db.isActive ? '' : 'none';
        wrapper.querySelector('.db-meta').innerHTML = `
          <span>${db.tables.length} ${db.tables.length === 1 ? 'جدول' : 'جداول'}</span>
          <span>•</span>
          <span>${relCount} ${relCount === 1 ? 'علاقة' : 'علاقات'}</span>
        `;
      }

      stage._relations = db.relations || [];

      let emptyDb = stage.querySelector('.empty-db-blueprint');
      let dbGrid = stage.querySelector('.db-tables-grid');

      if (db.tables.length === 0) {
        if (dbGrid) dbGrid.remove();
        if (!emptyDb) {
          emptyDb = document.createElement('div');
          emptyDb.className = 'empty-db-blueprint';
          stage.appendChild(emptyDb);
        }
        emptyDb.innerHTML = `تم إنشاء قاعدة البيانات <strong>${escapeHtml(db.name)}</strong> — اكتب <code>CREATE TABLE ...</code> لبناء الجداول بداخلها.`;
      } else {
        if (emptyDb) emptyDb.remove();
        if (!dbGrid) {
          dbGrid = document.createElement('div');
          dbGrid.className = 'db-tables-grid';
          stage.appendChild(dbGrid);
        }

        const existingCards = new Map();
        Array.from(dbGrid.children).forEach((card) => {
          if (card.dataset.tableKey) existingCards.set(card.dataset.tableKey, card);
        });

        const orderedCards = db.tables.map((table) => {
          const tableKey = table.name.toLowerCase();
          const snapKey = `${db.isExplicit ? db.name.toLowerCase() : 'default'}::${tableKey}`;
          const prev = prevSnapshot.get(snapKey) || { colNames: [], rowCount: 0, cardSig: '' };
          const isNewTable = !prevSnapshot.has(snapKey);
          const prevColSet = new Set(prev.colNames.map((c) => c.toLowerCase()));

          const isSelectForCard =
            serializedSelect &&
            serializedSelect.tableName.toLowerCase() === tableKey &&
            (!serializedSelect.dbName || !db.isExplicit || serializedSelect.dbName.toLowerCase() === db.name.toLowerCase());
          const cardSig = JSON.stringify({
            table,
            select: isSelectForCard ? serializedSelect : null
          });

          let card = existingCards.get(tableKey);
          if (!card) {
            card = buildTableCard(table, db, prevColSet, prev, activeSelect, isNewTable);
            if (isNewTable) spawnedAnimatedNode = true;
          } else if (cardSig !== prev.cardSig) {
            syncTableCardContents(card, table, db, prevColSet, prev, activeSelect);
          }

          nextSnapshot.set(snapKey, {
            colNames: table.columns.map((c) => c.name),
            rowCount: table.rows.length,
            cardSig
          });
          return card;
        });

        orderedCards.forEach((card, idx) => {
          const cur = dbGrid.children[idx];
          if (cur !== card) {
            dbGrid.insertBefore(card, cur || null);
          }
        });
        while (dbGrid.children.length > orderedCards.length) {
          dbGrid.lastElementChild.remove();
        }
      }

      orderedWrappers.push(wrapper);
    });

    orderedWrappers.forEach((wrapper, idx) => {
      const cur = tablesGrid.children[idx];
      if (cur !== wrapper) {
        tablesGrid.insertBefore(wrapper, cur || null);
      }
    });
    while (tablesGrid.children.length > orderedWrappers.length) {
      tablesGrid.lastElementChild.remove();
    }

    prevSnapshot = nextSnapshot;
    prevDbKeys = nextDbKeys;
    updateStatus(lastAction, activeSelect, state.errors, state.preludeErrors);
    drawAllRelationArrows();
    requestAnimationFrame(drawAllRelationArrows);
    if (spawnedAnimatedNode) {
      setTimeout(drawAllRelationArrows, 350);
    }
  }

  function updateStatus(lastAction, activeSelect, errors, preludeErrors) {
    const bgErrors = preludeErrors || lastEvaluatedState.preludeErrors;
    const activeTab = getActiveTab();
    editorStatus.className = 'editor-status';
    if (errors && errors.length > 0) {
      editorStatus.classList.add('status-warn');
      const extra = errors.length > 1 ? ` (+${errors.length - 1} أخطاء أخرى)` : '';
      statusText.textContent = `خطأ: ${errors[0].message}${extra}`;
      return;
    }
    if (!lastAction) {
      if (bgErrors && bgErrors.length > 0) {
        editorStatus.classList.add('status-warn');
        statusText.textContent = `تنبيه: يوجد خطأ في ملف البناء «${bgErrors[0].name}»`;
        return;
      }
      statusText.textContent =
        activeTab && activeTab.role === 'query'
          ? 'ملف استعلامات جاهز — استعلم عن أي قاعدة مفتوحة (USE أو db.table)'
          : 'جاهز — اكتب استعلاماً ليتم بناؤه صورياً';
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
      case 'COMMIT':
        editorStatus.classList.add('status-ok');
        statusText.textContent = 'تم تثبيت المعاملة (COMMIT)';
        break;
      case 'ROLLBACK':
        editorStatus.classList.add('status-ok');
        statusText.textContent = 'تم التراجع عن التغييرات غير المثبتة (ROLLBACK)';
        break;
      case 'SAVEPOINT':
        editorStatus.classList.add('status-ok');
        statusText.textContent = `تم إنشاء نقطة حفظ "${lastAction.name}"`;
        break;
      case 'ERROR':
        editorStatus.classList.add('status-warn');
        statusText.textContent = lastAction.message;
        break;
      default:
        statusText.textContent = 'تم تحديث العرض الصوري';
    }
  }

  function processEditorInput(skipDraftSave) {
    const code = sqlEditor.value;
    const activeTab = getActiveTab();
    if (activeTab) {
      activeTab.code = code;
      activeTab.savedId = activeSavedId;
    }
    syntaxHighlight.innerHTML = highlightSQL(code);
    updateLineNumbers();
    const state = window.SQLEngine.evaluateSQL(code, {
      preludeScripts: getPreludeScriptsForTab(activeTab),
      allowIncomplete: isDemoRunning
    });
    lastEvaluatedState = state;
    renderTables(state);
    renderTabsBar(state.preludeErrors);
    renderErrorOverlay(code, state.errors);
    updateGhostOverlay(code);
    updateActiveScriptIndicator();
    if (!isDemoRunning && !skipDraftSave) {
      scheduleDraftSave();
    }
  }

  // --- Persistence: Auto-Save Draft, Saved Scripts Library & .sql Import/Export ---
  function readSavedScripts() {
    try {
      const raw = localStorage.getItem(STORAGE_SAVED_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeSavedScripts(list) {
    try {
      localStorage.setItem(STORAGE_SAVED_KEY, JSON.stringify(list));
      return true;
    } catch {
      return false;
    }
  }

  function readWorkspaceTabs() {
    try {
      const raw = localStorage.getItem(STORAGE_TABS_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.tabs) || parsed.tabs.length === 0) return null;
      const validTabs = parsed.tabs
        .filter((t) => t && typeof t.code === 'string' && t.id)
        .map((t, i) => ({
          id: String(t.id),
          name: typeof t.name === 'string' && t.name.trim() ? t.name.trim() : `ملف ${i + 1}`,
          code: t.code,
          role: t.role === 'query' ? 'query' : 'schema',
          savedId: t.savedId || null
        }));
      if (validTabs.length === 0) return null;
      return {
        activeTabId: parsed.activeTabId || validTabs[0].id,
        tabs: validTabs
      };
    } catch {
      return null;
    }
  }

  function readDraft() {
    try {
      const raw = localStorage.getItem(STORAGE_DRAFT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed.code === 'string' ? parsed : null;
    } catch {
      return null;
    }
  }

  function writeDraftNow() {
    if (draftSaveTimer) {
      clearTimeout(draftSaveTimer);
      draftSaveTimer = null;
    }
    if (isDemoRunning) return;
    const active = getActiveTab();
    if (active) {
      active.code = sqlEditor.value;
      active.savedId = activeSavedId;
    }
    try {
      const isSingleBlank =
        workspaceTabs.length === 1 &&
        !workspaceTabs[0].code.trim() &&
        !workspaceTabs[0].savedId &&
        isGenericTabName(workspaceTabs[0].name);

      if (isSingleBlank) {
        localStorage.removeItem(STORAGE_TABS_KEY);
        localStorage.removeItem(STORAGE_DRAFT_KEY);
        if (autosaveHint) autosaveHint.classList.add('hidden');
      } else {
        localStorage.setItem(
          STORAGE_TABS_KEY,
          JSON.stringify({
            activeTabId,
            tabs: workspaceTabs,
            updatedAt: Date.now()
          })
        );
        if (autosaveHint) {
          autosaveHint.textContent = 'حُفظ تلقائياً';
          autosaveHint.classList.remove('hidden');
        }
      }
    } catch {}
  }

  function scheduleDraftSave() {
    if (draftSaveTimer) clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(writeDraftNow, 250);
  }

  function showTemporaryStatus(message, statusClass) {
    if (statusBannerTimer) clearTimeout(statusBannerTimer);
    editorStatus.className = `editor-status ${statusClass || 'status-ok'}`;
    statusText.textContent = message;
    statusBannerTimer = setTimeout(() => {
      updateStatus(
        lastEvaluatedState.lastAction,
        lastEvaluatedState.activeSelect,
        lastEvaluatedState.errors,
        lastEvaluatedState.preludeErrors
      );
    }, 2800);
  }

  function suggestScriptName(code) {
    const dbMatch = code.match(/\bCREATE\s+DATABASE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
    if (dbMatch) {
      return dbMatch[1].replace(/^[`"[]|[`"\]]$/g, '');
    }
    const tblMatch = code.match(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
    if (tblMatch) {
      return tblMatch[1].replace(/^[`"[]|[`"\]]$/g, '');
    }
    const active = getActiveTab();
    if (active && active.name && !isGenericTabName(active.name)) {
      return active.name;
    }
    return active && active.role === 'query' ? suggestTabName(code, 'query') : 'استعلام SQL';
  }

  function sanitizeFileName(name) {
    const cleaned = (name || '')
      .trim()
      .replace(/\.sql$/i, '')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/\s+/g, '_');
    return (cleaned || 'malekdb-query') + '.sql';
  }

  function formatSavedDate(ts) {
    if (!ts) return '';
    try {
      return new Intl.DateTimeFormat('ar', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }).format(new Date(ts));
    } catch {
      return '';
    }
  }

  function summarizeScript(code, role) {
    const lines = code ? code.split('\n').length : 0;
    const effectiveRole = role || detectTabRole(code);
    if (effectiveRole === 'query') {
      return `ملف استعلامات • ${lines} سطر`;
    }
    const st = window.SQLEngine.evaluateSQL(code);
    const dbs = (st.databases || []).filter((d) => d.isExplicit).length;
    const tbls = (st.databases || []).reduce((sum, d) => sum + d.tables.length, 0);
    const parts = [];
    if (dbs > 0) parts.push(`${dbs} قاعدة`);
    parts.push(`${tbls} ${tbls === 1 ? 'جدول' : 'جداول'}`);
    parts.push(`${lines} سطر`);
    return parts.join(' • ');
  }

  function updateActiveScriptIndicator() {
    if (!activeScriptBadge) return;
    const scripts = readSavedScripts();
    const active = activeSavedId ? scripts.find((s) => s.id === activeSavedId) : null;
    if (!active) {
      activeSavedId = null;
      activeScriptBadge.classList.add('hidden');
      activeScriptBadge.classList.remove('dirty');
      return;
    }
    const isDirty = sqlEditor.value !== active.code;
    activeScriptBadge.classList.remove('hidden');
    activeScriptBadge.classList.toggle('dirty', isDirty);
    activeScriptBadge.textContent = isDirty ? `● ${active.name}` : active.name;
    activeScriptBadge.title = isDirty
      ? `تعديلات غير محفوظة في «${active.name}» — اضغط Ctrl+S للحفظ`
      : `مفتوح من المحفوظات: ${active.name}`;
  }

  function exportSqlFile(code, rawName) {
    if (!code || !code.trim()) {
      showTemporaryStatus('المحرر فارغ — اكتب أوامر SQL أولاً للتصدير', 'status-warn');
      return;
    }
    const fileName = sanitizeFileName(rawName || suggestScriptName(code));
    const blob = new Blob([code], { type: 'application/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showTemporaryStatus(`تم تصدير الملف «${fileName}»`, 'status-ok');
  }

  function importSqlFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      stopAutoDemo();
      const role = detectTabRole(content);
      const baseName = file.name.replace(/\.sql$/i, '').trim() || suggestTabName(content, role);
      openScriptInWorkspace({
        code: content,
        name: baseName,
        role,
        savedId: null,
        reuseGenericEmpty: true
      });
      showTemporaryStatus(`تم استيراد الملف «${file.name}»`, 'status-ok');
    };
    reader.onerror = () => {
      showTemporaryStatus('تعذر قراءة الملف المحدد', 'status-warn');
    };
    reader.readAsText(file, 'utf-8');
  }

  function renderSavedScriptsList() {
    if (!savedList || !savedCountBadge) return;
    const scripts = readSavedScripts().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    savedCountBadge.textContent = String(scripts.length);

    const query = savedSearchInput ? savedSearchInput.value.trim().toLowerCase() : '';
    const filtered = query
      ? scripts.filter((s) => s.name.toLowerCase().includes(query) || s.code.toLowerCase().includes(query))
      : scripts;

    savedList.innerHTML = '';

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'saved-empty';
      empty.textContent = scripts.length === 0
        ? 'لا توجد قواعد أو استعلامات محفوظة بعد. اضغط «حفظ» أو Ctrl+S لحفظ عملك.'
        : 'لا توجد نتائج مطابقة للبحث.';
      savedList.appendChild(empty);
      return;
    }

    filtered.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'saved-item' + (item.id === activeSavedId ? ' active' : '');

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'saved-item-main';
      const dateStr = formatSavedDate(item.updatedAt);
      const metaText = [item.summary || '', dateStr].filter(Boolean).join(' • ');
      mainBtn.innerHTML = `
        <span class="saved-item-title">${escapeHtml(item.name)}</span>
        <span class="saved-item-meta">${escapeHtml(metaText)}</span>
      `;
      mainBtn.addEventListener('click', () => {
        stopAutoDemo();
        const role = item.role === 'query' || item.role === 'schema' ? item.role : detectTabRole(item.code);
        openScriptInWorkspace({
          code: item.code,
          name: item.name,
          role,
          savedId: item.id,
          reuseGenericEmpty: true
        });
        if (savedDropdown) savedDropdown.classList.remove('open');
        showTemporaryStatus(`تم فتح «${item.name}»`, 'status-ok');
      });

      const actions = document.createElement('div');
      actions.className = 'saved-item-actions';

      const exportBtn = document.createElement('button');
      exportBtn.type = 'button';
      exportBtn.className = 'saved-act-btn';
      exportBtn.title = 'تصدير كملف .sql';
      exportBtn.innerHTML = '<span class="material-symbols-rounded">download</span>';
      exportBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        exportSqlFile(item.code, item.name);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'saved-act-btn delete';
      delBtn.title = 'حذف من المحفوظات';
      delBtn.innerHTML = '<span class="material-symbols-rounded">delete</span>';
      let confirmResetTimer = null;
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (delBtn.dataset.confirm !== '1') {
          delBtn.dataset.confirm = '1';
          delBtn.classList.add('confirming');
          delBtn.textContent = 'تأكيد';
          confirmResetTimer = setTimeout(() => {
            delBtn.dataset.confirm = '';
            delBtn.classList.remove('confirming');
            delBtn.innerHTML = '<span class="material-symbols-rounded">delete</span>';
          }, 3000);
          return;
        }
        if (confirmResetTimer) clearTimeout(confirmResetTimer);
        const remaining = readSavedScripts().filter((s) => s.id !== item.id);
        writeSavedScripts(remaining);
        workspaceTabs.forEach((t) => {
          if (t.savedId === item.id) t.savedId = null;
        });
        if (activeSavedId === item.id) {
          activeSavedId = null;
          writeDraftNow();
          updateActiveScriptIndicator();
        }
        renderSavedScriptsList();
        showTemporaryStatus(`تم حذف «${item.name}» من المحفوظات`, 'status-ok');
      });

      actions.appendChild(exportBtn);
      actions.appendChild(delBtn);
      row.appendChild(mainBtn);
      row.appendChild(actions);
      savedList.appendChild(row);
    });
  }

  function openSaveModal(forceNew) {
    if (!saveScriptModal || !saveScriptNameInput) return;
    if (!sqlEditor.value.trim()) {
      showTemporaryStatus('المحرر فارغ — اكتب أوامر SQL أولاً للحفظ', 'status-warn');
      return;
    }
    const scripts = readSavedScripts();
    const active = activeSavedId ? scripts.find((s) => s.id === activeSavedId) : null;
    saveScriptNameInput.value = forceNew && active
      ? `${active.name} (نسخة)`
      : suggestScriptName(sqlEditor.value);
    saveScriptModal.classList.remove('hidden');
    if (savedDropdown) savedDropdown.classList.remove('open');
    setTimeout(() => {
      saveScriptNameInput.focus();
      saveScriptNameInput.select();
    }, 20);
  }

  function closeSaveModal() {
    if (!saveScriptModal) return;
    saveScriptModal.classList.add('hidden');
    sqlEditor.focus();
  }

  function saveCurrentOrPrompt(forceNew) {
    const code = sqlEditor.value;
    if (!code.trim()) {
      showTemporaryStatus('المحرر فارغ — اكتب أوامر SQL أولاً للحفظ', 'status-warn');
      return;
    }
    if (!forceNew && activeSavedId) {
      const scripts = readSavedScripts();
      const idx = scripts.findIndex((s) => s.id === activeSavedId);
      if (idx !== -1) {
        const activeTab = getActiveTab();
        const tabRole = activeTab ? activeTab.role : detectTabRole(code);
        scripts[idx] = {
          ...scripts[idx],
          code,
          role: tabRole,
          summary: summarizeScript(code, tabRole),
          updatedAt: Date.now()
        };
        if (writeSavedScripts(scripts)) {
          writeDraftNow();
          renderSavedScriptsList();
          updateActiveScriptIndicator();
          showTemporaryStatus(`تم حفظ التعديلات في «${scripts[idx].name}»`, 'status-ok');
        } else {
          showTemporaryStatus('تعذر الحفظ — مساحة التخزين ممتلئة', 'status-warn');
        }
        return;
      }
    }
    openSaveModal(Boolean(forceNew));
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
      processEditorInput(true);
      return;
    }

    const demoTab = workspaceTabs.find((t) => t.name === 'عرض تلقائي');
    if (demoTab) {
      demoTab.role = 'schema';
      demoTab.savedId = null;
      demoTab.code = '';
      if (demoTab.id !== activeTabId) {
        switchToTab(demoTab.id);
      }
    } else {
      const cur = getActiveTab();
      if (cur && !sqlEditor.value.trim() && !activeSavedId) {
        cur.role = 'schema';
        cur.name = 'عرض تلقائي';
        updateEditorPlaceholder();
      } else {
        createNewTab('schema', { name: 'عرض تلقائي', code: '' });
      }
    }

    isDemoRunning = true;
    activeSavedId = null;
    btnAutoDemo.classList.add('running');
    btnAutoDemo.innerHTML = `<span class="material-symbols-rounded btn-icon">stop</span><span>إيقاف العرض</span>`;
    resetVisualState();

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
        processEditorInput(true);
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

  if (btnEmptyOracleLab) {
    btnEmptyOracleLab.addEventListener('click', () => {
      stopAutoDemo();
      openScriptInWorkspace({
        code: PRESETS.oracleLab,
        name: PRESET_LABELS.oracleLab,
        role: 'schema',
        savedId: null,
        reuseGenericEmpty: true
      });
    });
  }

  if (btnToggleResults) {
    btnToggleResults.addEventListener('click', () => {
      forceShowResultTable = !forceShowResultTable;
      renderSelectResultCard(lastEvaluatedState.activeSelect);
    });
  }

  btnEmptySample.addEventListener('click', () => {
    stopAutoDemo();
    openScriptInWorkspace({
      code: PRESETS.students,
      name: PRESET_LABELS.students,
      role: 'schema',
      savedId: null,
      reuseGenericEmpty: true
    });
  });

  if (btnNewQueryTab) {
    btnNewQueryTab.addEventListener('click', () => {
      stopAutoDemo();
      createNewTab('query');
      showTemporaryStatus('تم فتح ملف جديد للاستعلامات فقط — يقرأ كل القواعد المفتوحة', 'status-ok');
    });
  }

  if (btnNewSchemaTab) {
    btnNewSchemaTab.addEventListener('click', () => {
      stopAutoDemo();
      createNewTab('schema');
      showTemporaryStatus('تم فتح ملف جديد لبناء قاعدة بيانات وجداول', 'status-ok');
    });
  }

  btnClear.addEventListener('click', () => {
    stopAutoDemo();
    const cur = getActiveTab();
    if (cur) {
      cur.code = '';
      cur.savedId = null;
    }
    activeSavedId = null;
    forceShowResultTable = false;
    sqlEditor.value = '';
    processEditorInput();
    writeDraftNow();
    sqlEditor.focus();
  });

  // Dropdown toggles
  btnLoadPreset.addEventListener('click', (e) => {
    e.stopPropagation();
    if (savedDropdown) savedDropdown.classList.remove('open');
    btnLoadPreset.parentElement.classList.toggle('open');
  });

  if (btnSavedScripts && savedDropdown) {
    btnSavedScripts.addEventListener('click', (e) => {
      e.stopPropagation();
      btnLoadPreset.parentElement.classList.remove('open');
      renderSavedScriptsList();
      savedDropdown.classList.toggle('open');
      if (savedDropdown.classList.contains('open') && savedSearchInput) {
        setTimeout(() => savedSearchInput.focus(), 20);
      }
    });
  }

  if (savedMenu) {
    savedMenu.addEventListener('click', (e) => e.stopPropagation());
  }

  if (savedSearchInput) {
    savedSearchInput.addEventListener('input', renderSavedScriptsList);
  }

  if (btnSaveScript) {
    btnSaveScript.addEventListener('click', () => {
      stopAutoDemo();
      saveCurrentOrPrompt(false);
    });
  }

  if (btnSaveAsNew) {
    btnSaveAsNew.addEventListener('click', () => {
      stopAutoDemo();
      saveCurrentOrPrompt(true);
    });
  }

  if (saveScriptForm) {
    saveScriptForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = saveScriptNameInput.value.trim();
      if (!name) return;
      const code = sqlEditor.value;
      const now = Date.now();
      const activeTab = getActiveTab();
      const tabRole = activeTab ? activeTab.role : detectTabRole(code);
      const newItem = {
        id: `scr_${now}_${Math.random().toString(36).slice(2, 7)}`,
        name,
        code,
        role: tabRole,
        summary: summarizeScript(code, tabRole),
        createdAt: now,
        updatedAt: now
      };
      const scripts = readSavedScripts();
      scripts.unshift(newItem);
      if (writeSavedScripts(scripts)) {
        activeSavedId = newItem.id;
        if (activeTab) {
          activeTab.name = name;
          activeTab.savedId = newItem.id;
        }
        writeDraftNow();
        renderTabsBar(lastEvaluatedState.preludeErrors);
        renderSavedScriptsList();
        updateActiveScriptIndicator();
        closeSaveModal();
        showTemporaryStatus(`تم حفظ «${name}» في محفوظاتك`, 'status-ok');
      } else {
        showTemporaryStatus('تعذر الحفظ — مساحة التخزين ممتلئة', 'status-warn');
      }
    });
  }

  if (btnCloseSaveModal) btnCloseSaveModal.addEventListener('click', closeSaveModal);
  if (btnCancelSaveModal) btnCancelSaveModal.addEventListener('click', closeSaveModal);
  if (saveScriptModal) {
    saveScriptModal.addEventListener('click', (e) => {
      if (e.target === saveScriptModal) closeSaveModal();
    });
  }

  if (btnExportSql) {
    btnExportSql.addEventListener('click', () => {
      const scripts = readSavedScripts();
      const active = activeSavedId ? scripts.find((s) => s.id === activeSavedId) : null;
      exportSqlFile(sqlEditor.value, active ? active.name : null);
    });
  }

  if (btnImportSql && sqlFileInput) {
    btnImportSql.addEventListener('click', () => {
      sqlFileInput.value = '';
      sqlFileInput.click();
    });
    sqlFileInput.addEventListener('change', () => {
      if (sqlFileInput.files && sqlFileInput.files[0]) {
        importSqlFile(sqlFileInput.files[0]);
      }
    });
  }

  if (editorWrapper) {
    editorWrapper.addEventListener('dragover', (e) => {
      e.preventDefault();
      editorWrapper.classList.add('drag-over');
    });
    editorWrapper.addEventListener('dragleave', () => {
      editorWrapper.classList.remove('drag-over');
    });
    editorWrapper.addEventListener('drop', (e) => {
      e.preventDefault();
      editorWrapper.classList.remove('drag-over');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) importSqlFile(file);
    });
  }

  document.addEventListener('click', () => {
    btnLoadPreset.parentElement.classList.remove('open');
    if (savedDropdown) savedDropdown.classList.remove('open');
  });

  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      stopAutoDemo();
      saveCurrentOrPrompt(e.shiftKey);
    } else if (mod && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      if (sqlFileInput) {
        sqlFileInput.value = '';
        sqlFileInput.click();
      }
    } else if (e.key === 'Escape') {
      if (saveScriptModal && !saveScriptModal.classList.contains('hidden')) {
        closeSaveModal();
      } else {
        btnLoadPreset.parentElement.classList.remove('open');
        if (savedDropdown) savedDropdown.classList.remove('open');
      }
    }
  });

  window.addEventListener('beforeunload', () => {
    writeDraftNow();
  });

  presetMenu.querySelectorAll('.dropdown-item').forEach((item) => {
    item.addEventListener('click', () => {
      const key = item.getAttribute('data-preset');
      if (PRESETS[key]) {
        stopAutoDemo();
        openScriptInWorkspace({
          code: PRESETS[key],
          name: PRESET_LABELS[key] || suggestTabName(PRESETS[key], 'schema'),
          role: 'schema',
          savedId: null,
          reuseGenericEmpty: true
        });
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

  // Initialize Multi-Tab Workspace from storage, legacy draft, or URL preset
  const urlParams = new URLSearchParams(window.location.search);
  const initialPreset = urlParams.get('preset');
  const savedWorkspace = readWorkspaceTabs();
  const savedScriptsList = readSavedScripts();

  if (savedWorkspace) {
    workspaceTabs = savedWorkspace.tabs.map((t) => ({
      ...t,
      savedId: t.savedId && savedScriptsList.some((s) => s.id === t.savedId) ? t.savedId : null
    }));
    activeTabId = workspaceTabs.some((t) => t.id === savedWorkspace.activeTabId)
      ? savedWorkspace.activeTabId
      : workspaceTabs[0].id;
    const active = getActiveTab();
    activeSavedId = active ? active.savedId : null;
    sqlEditor.value = active ? active.code : '';
    if (autosaveHint && workspaceTabs.some((t) => t.code.trim())) {
      autosaveHint.textContent = 'تم استرجاع آخر جلسة';
      autosaveHint.classList.remove('hidden');
    }
  } else {
    const draft = readDraft();
    if (draft && draft.code) {
      const role = detectTabRole(draft.code);
      const linkedId =
        draft.activeSavedId && savedScriptsList.some((s) => s.id === draft.activeSavedId)
          ? draft.activeSavedId
          : null;
      const linkedScript = linkedId ? savedScriptsList.find((s) => s.id === linkedId) : null;
      const tab = {
        id: makeTabId(),
        name: linkedScript ? linkedScript.name : suggestTabName(draft.code, role),
        code: draft.code,
        role,
        savedId: linkedId
      };
      workspaceTabs = [tab];
      activeTabId = tab.id;
      activeSavedId = linkedId;
      sqlEditor.value = tab.code;
      if (autosaveHint) {
        autosaveHint.textContent = 'تم استرجاع آخر جلسة';
        autosaveHint.classList.remove('hidden');
      }
    } else {
      const blank = {
        id: makeTabId(),
        name: 'البناء الأساسي',
        code: '',
        role: 'schema',
        savedId: null
      };
      workspaceTabs = [blank];
      activeTabId = blank.id;
      activeSavedId = null;
      sqlEditor.value = '';
    }
  }

  updateEditorPlaceholder();

  if (initialPreset && PRESETS[initialPreset]) {
    openScriptInWorkspace({
      code: PRESETS[initialPreset],
      name: PRESET_LABELS[initialPreset] || suggestTabName(PRESETS[initialPreset], 'schema'),
      role: 'schema',
      savedId: null,
      reuseGenericEmpty: true
    });
  } else {
    renderSavedScriptsList();
    processEditorInput(true);
  }
})();

