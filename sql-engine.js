/**
 * Live SQL Parser & Visual State Engine
 * Evaluates full and partial SQL scripts in real time so tables, columns,
 * constraints, rows, SELECT highlights, joins, subqueries, and query results update live.
 */
(function (global) {
  'use strict';

  const DATA_TYPES = new Set([
    'INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT', 'MEDIUMINT',
    'INT2', 'INT4', 'INT8',
    'NUMBER', 'DECIMAL', 'DEC', 'NUMERIC', 'FIXED', 'FLOAT', 'FLOAT4', 'FLOAT8', 'DOUBLE', 'REAL',
    'MONEY', 'SMALLMONEY',
    'VARCHAR', 'VARCHAR2', 'CHAR', 'NCHAR', 'NVARCHAR', 'NVARCHAR2',
    'TEXT', 'TINYTEXT', 'MEDIUMTEXT', 'LONGTEXT', 'NTEXT', 'LONG', 'CLOB', 'NCLOB', 'STRING',
    'BOOLEAN', 'BOOL', 'BIT',
    'DATE', 'DATETIME', 'DATETIME2', 'SMALLDATETIME', 'DATETIMEOFFSET',
    'TIMESTAMP', 'TIMESTAMPTZ', 'TIME', 'TIMETZ', 'YEAR', 'INTERVAL',
    'SERIAL', 'BIGSERIAL', 'SMALLSERIAL',
    'JSON', 'JSONB', 'XML', 'BLOB', 'TINYBLOB', 'MEDIUMBLOB', 'LONGBLOB',
    'BINARY', 'VARBINARY', 'BYTEA',
    'ENUM', 'SET', 'UUID', 'UNIQUEIDENTIFIER', 'INET', 'CIDR', 'MACADDR',
    'GEOMETRY', 'POINT', 'POLYGON'
  ]);

  const AGGREGATE_FUNCTIONS = new Set([
    'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'STDDEV', 'VARIANCE'
  ]);

  const VALID_SQL_FUNCTIONS = new Set([
    'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'STDDEV', 'VARIANCE',
    'CONCAT', 'UPPER', 'UCASE', 'LOWER', 'LCASE', 'INITCAP', 'LENGTH', 'CHAR_LENGTH', 'LEN',
    'SUBSTRING', 'SUBSTR', 'TRIM', 'LTRIM', 'RTRIM', 'REPLACE', 'LEFT', 'RIGHT',
    'REVERSE', 'INSTR', 'LPAD', 'RPAD',
    'ROUND', 'TRUNC', 'CEIL', 'CEILING', 'FLOOR', 'ABS', 'MOD', 'POWER', 'POW', 'SQRT',
    'RAND', 'TRUNCATE', 'SIGN',
    'NOW', 'SYSDATE', 'CURRENT_DATE', 'CURRENT_TIME', 'CURRENT_TIMESTAMP', 'CURDATE', 'CURTIME',
    'LOCALTIME', 'LOCALTIMESTAMP', 'UTC_DATE', 'UTC_TIME', 'UTC_TIMESTAMP',
    'GETDATE', 'UNIX_TIMESTAMP', 'FROM_UNIXTIME', 'STR_TO_DATE',
    'MONTHS_BETWEEN', 'ADD_MONTHS', 'NEXT_DAY', 'LAST_DAY',
    'TO_CHAR', 'TO_DATE', 'TO_NUMBER',
    'DATE', 'DATETIME', 'TIMESTAMP', 'TIME', 'YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE', 'SECOND',
    'DATEDIFF', 'TIMEDIFF', 'TIMESTAMPDIFF', 'TIMESTAMPADD', 'DATE_ADD', 'DATE_SUB', 'DATE_FORMAT', 'EXTRACT',
    'COALESCE', 'IFNULL', 'ISNULL', 'NVL', 'NVL2', 'DECODE', 'NULLIF', 'IF', 'IIF', 'CAST', 'CONVERT', 'UUID',
    'ROW_NUMBER', 'RANK', 'DENSE_RANK', 'LAG', 'LEAD', 'FIRST_VALUE', 'LAST_VALUE'
  ]);

  const TOP_LEVEL_CMD_RE = /^[ \t]*(CREATE\s+(?:TABLE|DATABASE)|USE\b|INSERT\s+INTO|SELECT\b|UPDATE\b|DELETE\s+FROM|ALTER\s+TABLE|DROP\s+(?:TABLE|DATABASE)|RENAME\b|TRUNCATE\b|DESC(?:RIBE)?\b|COMMIT\b|ROLLBACK\b|SAVEPOINT\b)/i;

  function stripCommentsPreserveOffsets(sql) {
    let out = '';
    let i = 0;
    let inSingle = false;
    let inDouble = false;

    while (i < sql.length) {
      const ch = sql[i];
      const next = sql[i + 1];

      if (!inDouble && ch === "'" && sql[i - 1] !== '\\') {
        inSingle = !inSingle;
        out += ch;
        i++;
        continue;
      }
      if (!inSingle && ch === '"' && sql[i - 1] !== '\\') {
        inDouble = !inDouble;
        out += ch;
        i++;
        continue;
      }

      if (!inSingle && !inDouble) {
        if (ch === '-' && next === '-') {
          while (i < sql.length && sql[i] !== '\n') {
            out += ' ';
            i++;
          }
          continue;
        }
        if (ch === '/' && next === '*') {
          out += '  ';
          i += 2;
          while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) {
            out += sql[i] === '\n' ? '\n' : ' ';
            i++;
          }
          if (i < sql.length) {
            out += '  ';
            i += 2;
          }
          continue;
        }
      }

      out += ch;
      i++;
    }
    return out;
  }

  function splitStatements(sql, errors, splitOpts) {
    const clean = stripCommentsPreserveOffsets(sql);
    const allowIncomplete = Boolean(splitOpts && splitOpts.allowIncomplete);
    const statements = [];
    let start = 0;
    let depth = 0;
    let inSingle = false;
    let inDouble = false;

    function pushSlice(endIdx, complete, alreadyReported) {
      const raw = clean.slice(start, endIdx);
      const leadingSpaces = raw.length - raw.trimStart().length;
      const trimmed = raw.trim();
      if (trimmed) {
        const startOffset = start + leadingSpaces;
        if (!complete && !alreadyReported && errors && !allowIncomplete) {
          const lastTok = trimmed.match(/(\S+)$/);
          const errStart = startOffset + (lastTok ? lastTok.index : 0);
          const errEnd = startOffset + trimmed.length;
          errors.push({
            start: errStart,
            end: Math.max(errStart + 1, errEnd),
            message: 'الفاصلة المنقوطة (;) ضرورية في نهاية كل أمر SQL'
          });
        }
        statements.push({
          text: trimmed,
          startOffset,
          complete,
          hasTrailingSpace: /\s$/.test(raw)
        });
      }
    }

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (!inDouble && ch === "'" && clean[i - 1] !== '\\') {
        inSingle = !inSingle;
      } else if (!inSingle && ch === '"' && clean[i - 1] !== '\\') {
        inDouble = !inDouble;
      } else if (!inSingle && !inDouble) {
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);

        if (depth === 0 && ch === '\n') {
          const rest = clean.slice(i + 1);
          const nextCmdMatch = rest.match(TOP_LEVEL_CMD_RE);
          if (nextCmdMatch) {
            const prevContent = clean.slice(start, i).trim();
            const isSubqueryFollow =
              /^SELECT\b/i.test(nextCmdMatch[1]) &&
              (/\bAS$/i.test(prevContent) || /^INSERT\s+INTO\b/i.test(prevContent));
            if (prevContent && !isSubqueryFollow) {
              const cmdOffset = i + 1 + (nextCmdMatch[0].length - nextCmdMatch[1].length);
              if (errors) {
                errors.push({
                  start: cmdOffset,
                  end: cmdOffset + nextCmdMatch[1].length,
                  message: 'نقص فاصلة منقوطة (;) في نهاية الأمر السابق'
                });
              }
              pushSlice(i, false, true);
              start = i + 1;
            }
          }
        }
      }

      if (ch === ';' && !inSingle && !inDouble) {
        pushSlice(i, true, false);
        start = i + 1;
        depth = 0;
      }
    }

    if (start < clean.length) {
      pushSlice(clean.length, false, false);
    }
    return statements;
  }

  function validateFunctionCalls(expr, exprStartOffset, errors) {
    if (!expr || !errors) return;
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < expr.length; i++) {
      const ch = expr[i];
      if (!inDouble && ch === "'" && expr[i - 1] !== '\\') inSingle = !inSingle;
      else if (!inSingle && ch === '"' && expr[i - 1] !== '\\') inDouble = !inDouble;
      else if (!inSingle && !inDouble && /[A-Za-z_]/.test(ch)) {
        const m = expr.slice(i).match(/^([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
        if (m && (i === 0 || !/[A-Za-z0-9_.]/.test(expr[i - 1]))) {
          const fnName = m[1].toUpperCase();
          if (
            !VALID_SQL_FUNCTIONS.has(fnName) &&
            !['IN', 'NOT', 'AND', 'OR', 'VALUES', 'EXISTS', 'OVER', 'SELECT', 'FROM', 'WHERE', 'ON', 'AS', 'ANY', 'ALL', 'SOME', 'BETWEEN', 'LIKE', 'CASE', 'WHEN', 'THEN', 'ELSE'].includes(fnName)
          ) {
            errors.push({
              start: exprStartOffset + i,
              end: exprStartOffset + i + m[1].length,
              message: `اسم دالة SQL غير معروف: "${m[1]}"`
            });
          }
          i += m[1].length - 1;
        }
      }
    }
  }

  function findSpanInStmt(stmt, regex, groupIndex) {
    const m = stmt.text.match(regex);
    if (!m) return { start: stmt.startOffset, end: stmt.startOffset + Math.min(stmt.text.length, 12) };
    const fullIdx = m.index;
    const target = groupIndex !== undefined && m[groupIndex] !== undefined ? m[groupIndex] : m[0];
    const subIdx = m[0].indexOf(target);
    const start = stmt.startOffset + fullIdx + (subIdx >= 0 ? subIdx : 0);
    return { start, end: start + target.length };
  }

  function splitTopLevelCommas(str) {
    const parts = [];
    let current = '';
    let depth = 0;
    let inSingle = false;
    let inDouble = false;

    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (!inDouble && ch === "'" && str[i - 1] !== '\\') inSingle = !inSingle;
      else if (!inSingle && ch === '"' && str[i - 1] !== '\\') inDouble = !inDouble;
      else if (!inSingle && !inDouble) {
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (ch === ',' && depth === 0) {
          parts.push(current.trim());
          current = '';
          continue;
        }
      }
      current += ch;
    }
    if (current.trim()) {
      parts.push(current.trim());
    }
    return parts;
  }

  function unquoteIdent(name) {
    if (!name) return '';
    return name.trim().replace(/^[`"[]|[`"\]]$/g, '');
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatLocalTimestamp(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function formatLocalDate(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function formatOracleDate(d) {
    return `${pad2(d.getDate())}-${pad2(d.getMonth() + 1)}-${d.getFullYear()}`;
  }

  function formatLocalTime(d) {
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  const MONTH_NAMES_FULL = [
    'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
    'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'
  ];
  const MONTH_NAMES_SHORT = [
    'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
    'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'
  ];
  const DAY_NAMES_FULL = [
    'SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'
  ];
  const DAY_NAMES_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

  function expandTwoDigitYear(yy) {
    const n = Number(yy);
    return n >= 50 ? 1900 + n : 2000 + n;
  }

  function parseMonthToken(monStr) {
    const up = monStr.trim().toUpperCase();
    let idx = MONTH_NAMES_SHORT.indexOf(up.slice(0, 3));
    if (idx !== -1) return idx;
    idx = MONTH_NAMES_FULL.indexOf(up);
    return idx;
  }

  function parseFlexibleDate(val) {
    if (val === null || val === undefined) return null;
    if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
    const s = String(val).trim();
    if (!s) return null;

    // YYYY-MM-DD[ HH:MM:SS]
    let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
    if (m) {
      return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
    }

    // DD-MM-YYYY or DD/MM/YYYY or DD-MM-YY or DD/MM/YY
    m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
    if (m) {
      const year = m[3].length === 2 ? expandTwoDigitYear(m[3]) : Number(m[3]);
      return new Date(year, Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
    }

    // DD-MON-YYYY or DD-MON-YY (Oracle default e.g. 22-FEB-81, 01-SEP-95)
    m = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/](\d{2,4})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
    if (m) {
      const monIdx = parseMonthToken(m[2]);
      if (monIdx !== -1) {
        const year = m[3].length === 2 ? expandTwoDigitYear(m[3]) : Number(m[3]);
        return new Date(year, monIdx, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0));
      }
    }

    // MONTH DD, YYYY (e.g. 'FEBRUARY 22, 1981')
    m = s.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{2,4})$/);
    if (m) {
      const monIdx = parseMonthToken(m[1]);
      if (monIdx !== -1) {
        const year = m[3].length === 2 ? expandTwoDigitYear(m[3]) : Number(m[3]);
        return new Date(year, monIdx, Number(m[2]));
      }
    }

    const parsed = new Date(s);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function formatToChar(val, fmt) {
    if (val === null || val === undefined) return null;
    if (fmt === undefined || fmt === null) return String(val);
    const fmtStr = String(fmt);

    const numVal = typeof val === 'number' ? val : Number(val);
    const isNumericFmt = !Number.isNaN(numVal) && val !== '' && /[90$L,.]/i.test(fmtStr) && !/[YMDHS]/i.test(fmtStr);
    if (isNumericFmt) {
      const hasDollar = fmtStr.includes('$');
      const dotIdx = fmtStr.indexOf('.');
      const decLen = dotIdx !== -1 ? fmtStr.slice(dotIdx + 1).replace(/[^09]/g, '').length : 0;
      const useGrouping = fmtStr.includes(',');
      const formatted = numVal.toLocaleString('en-US', {
        useGrouping,
        minimumFractionDigits: decLen,
        maximumFractionDigits: decLen
      });
      return hasDollar ? `$${formatted}` : formatted;
    }

    const d = parseFlexibleDate(val);
    if (!d) return String(val);

    let out = '';
    let i = 0;
    while (i < fmtStr.length) {
      if (fmtStr[i] === '"') {
        const endQ = fmtStr.indexOf('"', i + 1);
        if (endQ !== -1) {
          out += fmtStr.slice(i + 1, endQ);
          i = endQ + 1;
          continue;
        }
      }
      const rest = fmtStr.slice(i).toUpperCase();
      const h24 = d.getHours();
      const h12 = h24 % 12 || 12;
      const ampm = h24 >= 12 ? 'PM' : 'AM';

      if (rest.startsWith('YYYY')) { out += String(d.getFullYear()); i += 4; }
      else if (rest.startsWith('YY')) { out += pad2(d.getFullYear() % 100); i += 2; }
      else if (rest.startsWith('MONTH')) { out += MONTH_NAMES_FULL[d.getMonth()]; i += 5; }
      else if (rest.startsWith('MON')) { out += MONTH_NAMES_SHORT[d.getMonth()]; i += 3; }
      else if (rest.startsWith('MM')) { out += pad2(d.getMonth() + 1); i += 2; }
      else if (rest.startsWith('DAY')) { out += DAY_NAMES_FULL[d.getDay()]; i += 3; }
      else if (rest.startsWith('DY')) { out += DAY_NAMES_SHORT[d.getDay()]; i += 2; }
      else if (rest.startsWith('DD')) { out += pad2(d.getDate()); i += 2; }
      else if (rest.startsWith('HH24')) { out += pad2(h24); i += 4; }
      else if (rest.startsWith('HH12')) { out += pad2(h12); i += 4; }
      else if (rest.startsWith('HH')) { out += pad2(h12); i += 2; }
      else if (rest.startsWith('MI')) { out += pad2(d.getMinutes()); i += 2; }
      else if (rest.startsWith('SS')) { out += pad2(d.getSeconds()); i += 2; }
      else if (rest.startsWith('AM') || rest.startsWith('PM')) { out += ampm; i += 2; }
      else { out += fmtStr[i]; i++; }
    }
    return out;
  }

  function generatePseudoUuid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.floor(Math.random() * 16);
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function unwrapOuterParens(expr) {
    let s = (expr || '').trim();
    while (s.startsWith('(') && s.endsWith(')')) {
      let depth = 0;
      let inSingle = false;
      let inDouble = false;
      let wrapsWhole = true;
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (!inDouble && ch === "'" && s[i - 1] !== '\\') inSingle = !inSingle;
        else if (!inSingle && ch === '"' && s[i - 1] !== '\\') inDouble = !inDouble;
        else if (!inSingle && !inDouble) {
          if (ch === '(') depth++;
          else if (ch === ')') {
            depth--;
            if (depth === 0 && i < s.length - 1) {
              wrapsWhole = false;
              break;
            }
          }
        }
      }
      if (!wrapsWhole) break;
      s = s.slice(1, -1).trim();
    }
    return s;
  }

  function isDynamicSqlExpr(raw) {
    if (typeof raw !== 'string') return false;
    const s = unwrapOuterParens(raw).replace(/\s*\(\s*\d*\s*\)$/, '').trim().toUpperCase();
    return [
      'CURRENT_TIMESTAMP', 'NOW', 'LOCALTIMESTAMP', 'GETDATE', 'SYSDATE', 'UTC_TIMESTAMP',
      'CURRENT_DATE', 'CURDATE', 'UTC_DATE',
      'CURRENT_TIME', 'CURTIME', 'LOCALTIME', 'UTC_TIME',
      'UUID'
    ].includes(s);
  }

  function evaluateDynamicExpr(raw) {
    const s = unwrapOuterParens(String(raw)).replace(/\s*\(\s*\d*\s*\)$/, '').trim().toUpperCase();
    const now = new Date();
    switch (s) {
      case 'CURRENT_TIMESTAMP':
      case 'NOW':
      case 'LOCALTIMESTAMP':
      case 'GETDATE':
        return formatLocalTimestamp(now);
      case 'SYSDATE':
        return formatOracleDate(now);
      case 'UTC_TIMESTAMP':
        return now.toISOString().slice(0, 19).replace('T', ' ');
      case 'CURRENT_DATE':
      case 'CURDATE':
        return formatLocalDate(now);
      case 'UTC_DATE':
        return now.toISOString().slice(0, 10);
      case 'CURRENT_TIME':
      case 'CURTIME':
      case 'LOCALTIME':
        return formatLocalTime(now);
      case 'UTC_TIME':
        return now.toISOString().slice(11, 19);
      case 'UUID':
        return generatePseudoUuid();
      default:
        return null;
    }
  }

  function parseLiteral(raw) {
    if (raw === undefined || raw === null) return null;
    const s = raw.trim();
    if (!s || /^NULL$/i.test(s)) return null;
    if (/^TRUE$/i.test(s)) return true;
    if (/^FALSE$/i.test(s)) return false;
    if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) {
      return s.slice(1, -1).replace(/\\(['"])/g, '$1');
    }
    if (/^-?\d+(\.\d+)?$/.test(s)) {
      return Number(s);
    }
    return s;
  }

  function parseValueOrDynamic(raw) {
    if (raw === undefined || raw === null) return null;
    const trimmed = raw.trim();
    const isQuoted =
      (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
      (trimmed.startsWith('"') && trimmed.endsWith('"'));
    if (!isQuoted && isDynamicSqlExpr(trimmed)) {
      return evaluateDynamicExpr(trimmed);
    }
    return parseLiteral(trimmed);
  }

  function resolveColumnDefault(col) {
    if (!col || !col.constraints || col.constraints.defaultValue === undefined) {
      return null;
    }
    const defVal = col.constraints.defaultValue;
    if (col.constraints.defaultIsDynamic && typeof defVal === 'string') {
      return evaluateDynamicExpr(defVal);
    }
    return defVal;
  }

  function extractBalancedParens(str, openIdx) {
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    for (let i = openIdx; i < str.length; i++) {
      const c = str[i];
      if (!inDouble && c === "'" && str[i - 1] !== '\\') inSingle = !inSingle;
      else if (!inSingle && c === '"' && str[i - 1] !== '\\') inDouble = !inDouble;
      else if (!inSingle && !inDouble) {
        if (c === '(') depth++;
        else if (c === ')') {
          depth--;
          if (depth === 0) {
            return { text: str.slice(openIdx, i + 1), endIdx: i + 1 };
          }
        }
      }
    }
    return { text: str.slice(openIdx), endIdx: str.length };
  }

  function extractDefaultExpression(rest) {
    const m = rest.match(/\bDEFAULT\s+/i);
    if (!m) return null;
    let i = m.index + m[0].length;
    while (i < rest.length && /\s/.test(rest[i])) i++;
    if (i >= rest.length) return null;

    const ch = rest[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      while (j < rest.length) {
        if (rest[j] === '\\') {
          j += 2;
          continue;
        }
        if (rest[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      return rest.slice(i, j);
    }

    if (ch === '(') {
      return extractBalancedParens(rest, i).text;
    }

    const fnOrWord = rest.slice(i).match(/^(?:[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)|\S+)/);
    return fnOrWord ? fnOrWord[0] : null;
  }

  function extractInlineCheckExpression(rest) {
    const m = rest.match(/\bCHECK\s*\(/i);
    if (!m) return null;
    const openIdx = rest.indexOf('(', m.index);
    const balanced = extractBalancedParens(rest, openIdx);
    return unwrapOuterParens(balanced.text);
  }

  function parseColumnDefinition(defStr) {
    const trimmed = defStr.trim();
    if (!trimmed) return null;

    if (/^(PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CONSTRAINT|CHECK|INDEX|KEY)\b/i.test(trimmed)) {
      return { tableConstraint: trimmed };
    }

    const nameMatch = trimmed.match(/^([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s*(.*)$/s);
    if (!nameMatch) return null;

    const name = unquoteIdent(nameMatch[1]);
    let rest = (nameMatch[2] || '').trim();

    let type = '...';
    const multiWordMatch = rest.match(
      /^(TIMESTAMP(?:\s*\([^)]*\))?\s+WITH(?:OUT)?\s+TIME\s+ZONE|TIME(?:\s*\([^)]*\))?\s+WITH(?:OUT)?\s+TIME\s+ZONE|DOUBLE\s+PRECISION|CHARACTER\s+VARYING(?:\s*\([^)]*\))?|NATIONAL\s+(?:VARCHAR|CHAR)(?:\s*\([^)]*\))?)\s*(.*)$/is
    );
    if (multiWordMatch) {
      type = multiWordMatch[1].toUpperCase().replace(/\s+/g, ' ').replace(/\s*\(\s*/g, '(').replace(/\s*\)\s*/g, ')');
      rest = (multiWordMatch[2] || '').trim();
    } else {
      const typeMatch = rest.match(/^([A-Za-z][A-Za-z0-9_]*(?:\s*\([^)]*\))?)\s*(.*)$/s);
      if (typeMatch) {
        const baseType = typeMatch[1].split('(')[0].toUpperCase();
        if (DATA_TYPES.has(baseType)) {
          type = typeMatch[1].toUpperCase().replace(/\s+/g, '');
          rest = (typeMatch[2] || '').trim();
        }
      }
    }

    const modMatch = rest.match(/^((?:UNSIGNED|SIGNED|ZEROFILL)(?:\s+(?:UNSIGNED|SIGNED|ZEROFILL))*)\s*(.*)$/is);
    if (modMatch && type !== '...') {
      rest = (modMatch[2] || '').trim();
    }

    const upperRest = rest.toUpperCase();
    const checkExpr = extractInlineCheckExpression(rest);
    const constraints = {
      pk: /\bPRIMARY\s+KEY\b/i.test(upperRest),
      notNull: /\bNOT\s+NULL\b/i.test(upperRest),
      unique: /\bUNIQUE\b/i.test(upperRest),
      autoIncrement: /\bAUTO_INCREMENT\b|\bAUTOINCREMENT\b|\bIDENTITY\b/i.test(upperRest) ||
        type === 'SERIAL' || type === 'BIGSERIAL' || type === 'SMALLSERIAL',
      defaultValue: undefined,
      defaultIsDynamic: false,
      onUpdateDynamic: null,
      checkExpr: checkExpr || null,
      fk: null
    };

    const rawDefault = extractDefaultExpression(rest);
    if (rawDefault !== null) {
      const unwrapped = unwrapOuterParens(rawDefault);
      const isQuoted =
        (unwrapped.startsWith("'") && unwrapped.endsWith("'")) ||
        (unwrapped.startsWith('"') && unwrapped.endsWith('"'));
      if (!isQuoted && isDynamicSqlExpr(unwrapped)) {
        constraints.defaultValue = unwrapped.toUpperCase();
        constraints.defaultIsDynamic = true;
      } else {
        constraints.defaultValue = parseLiteral(unwrapped);
      }
    }

    const onUpdateMatch = rest.match(/\bON\s+UPDATE\s+([A-Za-z_][A-Za-z0-9_]*(?:\s*\([^)]*\))?)/i);
    if (onUpdateMatch && isDynamicSqlExpr(onUpdateMatch[1])) {
      constraints.onUpdateDynamic = onUpdateMatch[1].toUpperCase();
    }

    const fkMatch = rest.match(/\bREFERENCES\s+([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)\s*\(([^)]+)\)/i);
    if (fkMatch) {
      const refTableRaw = fkMatch[1].includes('.') ? fkMatch[1].split('.').pop() : fkMatch[1];
      constraints.fk = {
        table: unquoteIdent(refTableRaw),
        column: unquoteIdent(fkMatch[2])
      };
    }

    return {
      name,
      type,
      constraints
    };
  }

  function applyTableConstraint(constraintStr, tableObj) {
    const cStr = constraintStr.trim();
    const namedMatch = cStr.match(/^CONSTRAINT\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+([\s\S]+)$/i);
    const constraintName = namedMatch ? unquoteIdent(namedMatch[1]) : null;
    const body = namedMatch ? namedMatch[2].trim() : cStr;

    const pkMatch = body.match(/^PRIMARY\s+KEY\s*\(([^)]+)\)/i);
    if (pkMatch) {
      const cols = pkMatch[1].split(',').map(unquoteIdent);
      cols.forEach((cn) => {
        const col = tableObj.columns.find((c) => c.name.toLowerCase() === cn.toLowerCase());
        if (col) col.constraints.pk = true;
      });
      tableObj.constraintDefs.push({
        name: constraintName || `${tableObj.name}_PK`,
        type: 'P',
        columns: cols
      });
      return true;
    }

    const uqMatch = body.match(/^UNIQUE\s*\(([^)]+)\)/i);
    if (uqMatch) {
      const cols = uqMatch[1].split(',').map(unquoteIdent);
      cols.forEach((cn) => {
        const col = tableObj.columns.find((c) => c.name.toLowerCase() === cn.toLowerCase());
        if (col) col.constraints.unique = true;
      });
      tableObj.constraintDefs.push({
        name: constraintName || `${tableObj.name}_UK`,
        type: 'U',
        columns: cols
      });
      return true;
    }

    const fkMatch = body.match(
      /^FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)\s*\(([^)]+)\)/i
    );
    if (fkMatch) {
      const localCols = fkMatch[1].split(',').map(unquoteIdent);
      const refTblRaw = fkMatch[2].includes('.') ? fkMatch[2].split('.').pop() : fkMatch[2];
      const refTbl = unquoteIdent(refTblRaw);
      const refCols = fkMatch[3].split(',').map(unquoteIdent);
      localCols.forEach((lc, idx) => {
        const col = tableObj.columns.find((c) => c.name.toLowerCase() === lc.toLowerCase());
        if (col) {
          col.constraints.fk = { table: refTbl, column: refCols[idx] || refCols[0] };
        }
      });
      tableObj.constraintDefs.push({
        name: constraintName || `${tableObj.name}_FK`,
        type: 'R',
        columns: localCols,
        refTable: refTbl,
        refColumns: refCols
      });
      return true;
    }

    const ckMatch = body.match(/^CHECK\s*\(/i);
    if (ckMatch) {
      const openIdx = body.indexOf('(');
      const checkExpr = unwrapOuterParens(extractBalancedParens(body, openIdx).text);
      const matchedCols = [];
      tableObj.columns.forEach((col) => {
        const esc = col.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${esc}\\b`, 'i').test(checkExpr)) {
          matchedCols.push(col.name);
          if (!col.constraints.checkExpr) col.constraints.checkExpr = checkExpr;
        }
      });
      tableObj.constraintDefs.push({
        name: constraintName || `${tableObj.name}_CK`,
        type: 'C',
        columns: matchedCols,
        checkExpr
      });
      return true;
    }
    return false;
  }

  function handleCreateTable(stmtText, isComplete, tables, execCtx) {
    // Support CREATE TABLE t [(col1, ...)] AS SELECT ...
    const ctasMatch = stmtText.match(
      /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?(?:\.[`"\[]?[\w\u0600-\u06FF]+[`"\]]?)?)\s*(?:\(([^)]*)\)\s*)?AS\s+(SELECT[\s\S]+)$/i
    );
    if (ctasMatch) {
      const rawName = ctasMatch[1];
      const tableName = unquoteIdent(rawName.includes('.') ? rawName.split('.').pop() : rawName);
      const aliasList = ctasMatch[2] ? splitTopLevelCommas(ctasMatch[2]).map(unquoteIdent) : null;
      const selectRes = evaluateSelectQuery(ctasMatch[3], { ...execCtx, tables });
      if (!selectRes || selectRes.type === 'ERROR') return selectRes;

      const columns = selectRes.resultColumns.map((colName, idx) => {
        const finalName = (aliasList && aliasList[idx]) ? aliasList[idx] : colName;
        const sampleVal = selectRes.resultRows.find((r) => r[colName] !== null && r[colName] !== undefined);
        let inferredType = 'VARCHAR2(50)';
        if (sampleVal) {
          const v = sampleVal[colName];
          if (typeof v === 'number') inferredType = 'NUMBER';
          else if (parseFlexibleDate(v) && /\d{2,4}[-/]\d{1,2}[-/]\d{2,4}/.test(String(v))) inferredType = 'DATE';
        }
        return {
          name: finalName,
          type: inferredType,
          constraints: {
            pk: false,
            notNull: false,
            unique: false,
            autoIncrement: false,
            defaultValue: undefined,
            defaultIsDynamic: false,
            onUpdateDynamic: null,
            checkExpr: null,
            fk: null
          }
        };
      });

      const rows = selectRes.resultRows.map((srcRow) => {
        const newRow = {};
        selectRes.resultColumns.forEach((srcCol, idx) => {
          newRow[columns[idx].name] = srcRow[srcCol];
        });
        return newRow;
      });

      const tableObj = {
        name: tableName,
        columns,
        rows,
        autoIncCounters: {},
        constraintDefs: [],
        status: 'ready'
      };
      tables.set(tableName.toLowerCase(), tableObj);
      return { type: 'CREATE', tableName, status: 'ready', colCount: columns.length };
    }

    const headerMatch = stmtText.match(
      /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?(?:\.[`"\[]?[\w\u0600-\u06FF]+[`"\]]?)?)\s*(?:\(([\s\S]*))?$/i
    );
    if (!headerMatch) return null;
    if (!isComplete && headerMatch[2] === undefined) return null;

    const rawName = headerMatch[1];
    const tableName = unquoteIdent(rawName.includes('.') ? rawName.split('.').pop() : rawName);
    let body = headerMatch[2] || '';

    let hasClosingParen = false;
    if (body) {
      let depth = 1;
      let inSingle = false;
      let inDouble = false;
      let endIdx = body.length;
      for (let i = 0; i < body.length; i++) {
        const ch = body[i];
        if (!inDouble && ch === "'" && body[i - 1] !== '\\') inSingle = !inSingle;
        else if (!inSingle && ch === '"' && body[i - 1] !== '\\') inDouble = !inDouble;
        else if (!inSingle && !inDouble) {
          if (ch === '(') depth++;
          else if (ch === ')') {
            depth--;
            if (depth === 0) {
              endIdx = i;
              hasClosingParen = true;
              break;
            }
          }
        }
      }
      body = body.slice(0, endIdx);
    }

    const columns = [];
    const tableConstraints = [];

    if (body.trim()) {
      const parts = splitTopLevelCommas(body);
      for (let pIdx = 0; pIdx < parts.length; pIdx++) {
        const part = parts[pIdx];
        const isLastPart = pIdx === parts.length - 1;
        const nameStillTyping =
          isLastPart &&
          !isComplete &&
          !hasClosingParen &&
          !/[,)\s]$/.test(body) &&
          !/\s/.test(part);
        if (nameStillTyping) continue;

        const parsed = parseColumnDefinition(part);
        if (!parsed) continue;
        if (parsed.tableConstraint) {
          tableConstraints.push(parsed.tableConstraint);
        } else {
          columns.push(parsed);
        }
      }
    }

    const status = columns.length === 0
      ? 'empty'
      : (isComplete || hasClosingParen)
        ? 'ready'
        : 'building';

    const tableObj = {
      name: tableName,
      columns,
      rows: [],
      autoIncCounters: {},
      constraintDefs: [],
      status
    };

    columns.forEach((c) => {
      if (c.constraints.notNull) {
        tableObj.constraintDefs.push({ name: `${tableName}_${c.name}_NN`, type: 'C', columns: [c.name] });
      }
      if (c.constraints.pk) {
        tableObj.constraintDefs.push({ name: `${tableName}_${c.name}_PK`, type: 'P', columns: [c.name] });
      }
      if (c.constraints.unique) {
        tableObj.constraintDefs.push({ name: `${tableName}_${c.name}_UK`, type: 'U', columns: [c.name] });
      }
      if (c.constraints.fk) {
        tableObj.constraintDefs.push({
          name: `${tableName}_${c.name}_FK`,
          type: 'R',
          columns: [c.name],
          refTable: c.constraints.fk.table,
          refColumns: [c.constraints.fk.column]
        });
      }
      if (c.constraints.checkExpr) {
        tableObj.constraintDefs.push({
          name: `${tableName}_${c.name}_CK`,
          type: 'C',
          columns: [c.name],
          checkExpr: c.constraints.checkExpr
        });
      }
    });

    tableConstraints.forEach((tc) => applyTableConstraint(tc, tableObj));

    tables.set(tableName.toLowerCase(), tableObj);
    return { type: 'CREATE', tableName, status, colCount: columns.length };
  }

  function handleAlterTable(stmtText, tables) {
    // ADD CONSTRAINT ...
    const addConstraintMatch = stmtText.match(
      /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+ADD\s+((?:CONSTRAINT\s+[\w\u0600-\u06FF`"\[\]]+\s+)?(?:PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CHECK)[\s\S]+)$/i
    );
    if (addConstraintMatch) {
      const table = tables.get(unquoteIdent(addConstraintMatch[1]).toLowerCase());
      if (!table) return { type: 'ERROR', message: `الجدول ${unquoteIdent(addConstraintMatch[1])} غير موجود` };
      applyTableConstraint(addConstraintMatch[2], table);
      return { type: 'ALTER', tableName: table.name };
    }

    // DROP CONSTRAINT <name>
    const dropConstraintMatch = stmtText.match(
      /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+DROP\s+CONSTRAINT\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)(?:\s+CASCADE)?$/i
    );
    if (dropConstraintMatch) {
      const table = tables.get(unquoteIdent(dropConstraintMatch[1]).toLowerCase());
      if (!table) return { type: 'ERROR', message: `الجدول ${unquoteIdent(dropConstraintMatch[1])} غير موجود` };
      const cName = unquoteIdent(dropConstraintMatch[2]).toLowerCase();
      const idx = table.constraintDefs.findIndex((d) => d.name.toLowerCase() === cName);
      if (idx !== -1) {
        const def = table.constraintDefs[idx];
        table.constraintDefs.splice(idx, 1);
        def.columns.forEach((cn) => {
          const col = table.columns.find((c) => c.name.toLowerCase() === cn.toLowerCase());
          if (!col) return;
          if (def.type === 'P') col.constraints.pk = false;
          if (def.type === 'U') col.constraints.unique = false;
          if (def.type === 'R') col.constraints.fk = null;
          if (def.type === 'C' && def.checkExpr) col.constraints.checkExpr = null;
        });
      }
      return { type: 'ALTER', tableName: table.name };
    }

    // DROP PRIMARY KEY [CASCADE]
    const dropPkMatch = stmtText.match(
      /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+DROP\s+PRIMARY\s+KEY(?:\s+CASCADE)?$/i
    );
    if (dropPkMatch) {
      const table = tables.get(unquoteIdent(dropPkMatch[1]).toLowerCase());
      if (!table) return { type: 'ERROR', message: `الجدول ${unquoteIdent(dropPkMatch[1])} غير موجود` };
      table.columns.forEach((c) => { c.constraints.pk = false; });
      table.constraintDefs = table.constraintDefs.filter((d) => d.type !== 'P');
      if (/\bCASCADE\b/i.test(stmtText)) {
        for (const other of tables.values()) {
          other.columns.forEach((c) => {
            if (c.constraints.fk && c.constraints.fk.table.toLowerCase() === table.name.toLowerCase()) {
              c.constraints.fk = null;
            }
          });
        }
      }
      return { type: 'ALTER', tableName: table.name };
    }

    // ALTER COLUMN ... SET DEFAULT / DROP DEFAULT
    const setDefaultMatch = stmtText.match(
      /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+ALTER\s+(?:COLUMN\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+(SET\s+DEFAULT\s+[\s\S]+|DROP\s+DEFAULT)$/i
    );
    if (setDefaultMatch) {
      const table = tables.get(unquoteIdent(setDefaultMatch[1]).toLowerCase());
      if (!table) return { type: 'ERROR', message: `الجدول ${unquoteIdent(setDefaultMatch[1])} غير موجود` };
      const colName = unquoteIdent(setDefaultMatch[2]).toLowerCase();
      const col = table.columns.find((c) => c.name.toLowerCase() === colName);
      if (col) {
        if (/^DROP\s+DEFAULT$/i.test(setDefaultMatch[3].trim())) {
          col.constraints.defaultValue = undefined;
          col.constraints.defaultIsDynamic = false;
        } else {
          const rawDefault = extractDefaultExpression('DEFAULT ' + setDefaultMatch[3].replace(/^SET\s+DEFAULT\s+/i, ''));
          if (rawDefault !== null) {
            const unwrapped = unwrapOuterParens(rawDefault);
            const isQuoted =
              (unwrapped.startsWith("'") && unwrapped.endsWith("'")) ||
              (unwrapped.startsWith('"') && unwrapped.endsWith('"'));
            if (!isQuoted && isDynamicSqlExpr(unwrapped)) {
              col.constraints.defaultValue = unwrapped.toUpperCase();
              col.constraints.defaultIsDynamic = true;
            } else {
              col.constraints.defaultValue = parseLiteral(unwrapped);
              col.constraints.defaultIsDynamic = false;
            }
          }
        }
      }
      return { type: 'ALTER', tableName: table.name };
    }

    // MODIFY [COLUMN] (col def) or MODIFY [COLUMN] col def
    const modifyMatch = stmtText.match(
      /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+(?:MODIFY|ALTER)\s+(?:COLUMN\s+)?([\s\S]+)$/i
    );
    if (modifyMatch) {
      const table = tables.get(unquoteIdent(modifyMatch[1]).toLowerCase());
      if (!table) return { type: 'ERROR', message: `الجدول ${unquoteIdent(modifyMatch[1])} غير موجود` };
      const inner = unwrapOuterParens(modifyMatch[2]);
      const parts = splitTopLevelCommas(inner);
      for (const p of parts) {
        const newCol = parseColumnDefinition(p);
        if (newCol && !newCol.tableConstraint) {
          const idx = table.columns.findIndex((c) => c.name.toLowerCase() === newCol.name.toLowerCase());
          if (idx !== -1) {
            const prevConstraints = table.columns[idx].constraints;
            newCol.constraints.pk = newCol.constraints.pk || prevConstraints.pk;
            if (!newCol.constraints.fk && prevConstraints.fk) newCol.constraints.fk = prevConstraints.fk;
            table.columns[idx] = newCol;
          }
        }
      }
      return { type: 'ALTER', tableName: table.name };
    }

    // CHANGE [COLUMN] old_name new_def
    const changeMatch = stmtText.match(
      /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+CHANGE\s+(?:COLUMN\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+([\s\S]+)$/i
    );
    if (changeMatch) {
      const table = tables.get(unquoteIdent(changeMatch[1]).toLowerCase());
      if (!table) return { type: 'ERROR', message: `الجدول ${unquoteIdent(changeMatch[1])} غير موجود` };
      const oldName = unquoteIdent(changeMatch[2]);
      const newCol = parseColumnDefinition(changeMatch[3]);
      if (newCol && !newCol.tableConstraint) {
        const idx = table.columns.findIndex((c) => c.name.toLowerCase() === oldName.toLowerCase());
        if (idx !== -1) {
          const prevName = table.columns[idx].name;
          table.columns[idx] = newCol;
          if (prevName !== newCol.name) {
            table.rows.forEach((r) => {
              r[newCol.name] = r[prevName];
              delete r[prevName];
            });
          }
        }
        return { type: 'ALTER', tableName: table.name };
      }
    }

    // ADD [COLUMN] (col1 ..., col2 ...) or ADD [COLUMN] col ...
    const addMatch = stmtText.match(
      /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+ADD\s+(?:COLUMN\s+)?([\s\S]+)$/i
    );
    if (addMatch) {
      const table = tables.get(unquoteIdent(addMatch[1]).toLowerCase());
      if (!table) return { type: 'ERROR', message: `الجدول ${unquoteIdent(addMatch[1])} غير موجود` };
      const inner = unwrapOuterParens(addMatch[2]);
      const parts = splitTopLevelCommas(inner);
      for (const p of parts) {
        const col = parseColumnDefinition(p);
        if (col && col.tableConstraint) {
          applyTableConstraint(col.tableConstraint, table);
        } else if (col) {
          const exists = table.columns.some((c) => c.name.toLowerCase() === col.name.toLowerCase());
          if (!exists) {
            table.columns.push(col);
            table.rows.forEach((r) => {
              r[col.name] = col.constraints.defaultValue !== undefined ? resolveColumnDefault(col) : null;
            });
          }
        }
      }
      return { type: 'ALTER', tableName: table.name };
    }

    // DROP [COLUMN] col
    const dropMatch = stmtText.match(
      /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+DROP\s+(?:COLUMN\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i
    );
    if (dropMatch) {
      const table = tables.get(unquoteIdent(dropMatch[1]).toLowerCase());
      if (!table) return null;
      const colName = unquoteIdent(dropMatch[2]).toLowerCase();
      table.columns = table.columns.filter((c) => c.name.toLowerCase() !== colName);
      table.rows.forEach((r) => {
        const k = Object.keys(r).find((key) => key.toLowerCase() === colName);
        if (k) delete r[k];
      });
      return { type: 'ALTER', tableName: table.name };
    }
    return null;
  }

  // ==================== Unified SQL Expression Tokenizer & Evaluator ====================

  function resolveFromRowCtx(ident, rowCtx) {
    if (!rowCtx) return undefined;
    if (rowCtx.computed) {
      const cKey = Object.keys(rowCtx.computed).find((k) => k.toLowerCase() === ident.toLowerCase());
      if (cKey !== undefined) return rowCtx.computed[cKey];
    }

    if (ident.includes('.')) {
      const [tblPart, colPart] = ident.split('.');
      const targetAlias = tblPart.toLowerCase();
      if (rowCtx.sources) {
        const src = rowCtx.sources.find(
          (s) => s.alias.toLowerCase() === targetAlias || s.tableName.toLowerCase() === targetAlias
        );
        if (src && src.row) {
          const k = Object.keys(src.row).find((rk) => rk.toLowerCase() === colPart.toLowerCase());
          return k !== undefined ? src.row[k] : null;
        }
      }
      return undefined;
    }

    if (rowCtx.sources) {
      for (const src of rowCtx.sources) {
        if (!src.row) continue;
        const k = Object.keys(src.row).find((rk) => rk.toLowerCase() === ident.toLowerCase());
        if (k !== undefined) return src.row[k];
      }
      return undefined;
    }

    const key = Object.keys(rowCtx).find((k) => k.toLowerCase() === ident.toLowerCase());
    return key !== undefined ? rowCtx[key] : undefined;
  }

  function sqlAnd(a, b) {
    if (a === false || b === false) return false;
    if (a === true && b === true) return true;
    return null;
  }

  function sqlOr(a, b) {
    if (a === true || b === true) return true;
    if (a === false && b === false) return false;
    return null;
  }

  function sqlNot(a) {
    if (a === null || a === undefined) return null;
    return !a;
  }

  function compareValues(op, leftVal, rightVal) {
    if (leftVal === null || leftVal === undefined || rightVal === null || rightVal === undefined) {
      return null;
    }
    const numL = typeof leftVal === 'number' ? leftVal : Number(leftVal);
    const numR = typeof rightVal === 'number' ? rightVal : Number(rightVal);
    const bothNum = !Number.isNaN(numL) && !Number.isNaN(numR) && leftVal !== '' && rightVal !== '';

    let a, b;
    if (bothNum) {
      a = numL;
      b = numR;
    } else {
      const dL = !bothNum && typeof leftVal === 'string' && /[-/]/.test(leftVal) ? parseFlexibleDate(leftVal) : null;
      const dR = !bothNum && typeof rightVal === 'string' && /[-/]/.test(rightVal) ? parseFlexibleDate(rightVal) : null;
      if (dL && dR) {
        a = dL.getTime();
        b = dR.getTime();
      } else {
        a = String(leftVal).toLowerCase();
        b = String(rightVal).toLowerCase();
      }
    }

    switch (op) {
      case '=': return a === b;
      case '!=':
      case '<>': return a !== b;
      case '>': return a > b;
      case '<': return a < b;
      case '>=': return a >= b;
      case '<=': return a <= b;
      default: return false;
    }
  }

  function evalScalarFunction(fnName, args) {
    const fn = fnName.toUpperCase();
    const a0 = args[0];
    const a1 = args[1];
    const a2 = args[2];
    switch (fn) {
      case 'UPPER':
      case 'UCASE': return a0 == null ? null : String(a0).toUpperCase();
      case 'LOWER':
      case 'LCASE': return a0 == null ? null : String(a0).toLowerCase();
      case 'INITCAP':
        return a0 == null
          ? null
          : String(a0).toLowerCase().replace(/\b([a-z\u00C0-\u024F])/g, (m) => m.toUpperCase());
      case 'LENGTH':
      case 'CHAR_LENGTH':
      case 'LEN': return a0 == null ? null : String(a0).length;
      case 'TRIM': {
        if (a0 == null) return null;
        if (a1 === undefined) return String(a0).trim();
        const ch = String(a1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const mode = (a2 || 'BOTH').toUpperCase();
        let res = String(a0);
        if (mode === 'LEADING' || mode === 'BOTH') res = res.replace(new RegExp(`^(?:${ch})+`), '');
        if (mode === 'TRAILING' || mode === 'BOTH') res = res.replace(new RegExp(`(?:${ch})+$`), '');
        return res;
      }
      case 'LTRIM': return a0 == null ? null : String(a0).trimStart();
      case 'RTRIM': return a0 == null ? null : String(a0).trimEnd();
      case 'CONCAT': return args.map((v) => (v == null ? '' : String(v))).join('');
      case 'SUBSTRING':
      case 'SUBSTR': {
        if (a0 == null) return null;
        const start = Math.max(0, (Number(a1) || 1) - 1);
        return a2 !== undefined ? String(a0).slice(start, start + Number(a2)) : String(a0).slice(start);
      }
      case 'INSTR': {
        if (a0 == null || a1 == null) return null;
        const startPos = Math.max(0, (Number(a2) || 1) - 1);
        const idx = String(a0).indexOf(String(a1), startPos);
        return idx === -1 ? 0 : idx + 1;
      }
      case 'LPAD': {
        if (a0 == null) return null;
        const targetLen = Number(a1) || 0;
        const pad = a2 != null ? String(a2) : ' ';
        const s = String(a0);
        if (s.length >= targetLen) return s.slice(0, targetLen);
        return s.padStart(targetLen, pad);
      }
      case 'RPAD': {
        if (a0 == null) return null;
        const targetLen = Number(a1) || 0;
        const pad = a2 != null ? String(a2) : ' ';
        const s = String(a0);
        if (s.length >= targetLen) return s.slice(0, targetLen);
        return s.padEnd(targetLen, pad);
      }
      case 'REPLACE': return a0 == null ? null : String(a0).split(String(a1 ?? '')).join(String(a2 ?? ''));
      case 'LEFT': return a0 == null ? null : String(a0).slice(0, Number(a1) || 0);
      case 'RIGHT': return a0 == null ? null : String(a0).slice(-(Number(a1) || 0));
      case 'REVERSE': return a0 == null ? null : String(a0).split('').reverse().join('');
      case 'ABS': return a0 == null ? null : Math.abs(Number(a0));
      case 'ROUND': {
        if (a0 == null) return null;
        if (typeof a0 === 'string' && Number.isNaN(Number(a0))) {
          const d = parseFlexibleDate(a0);
          if (!d) return null;
          const unit = String(a1 || 'DAY').toUpperCase();
          if (unit === 'MONTH') {
            return formatOracleDate(d.getDate() >= 16 ? new Date(d.getFullYear(), d.getMonth() + 1, 1) : new Date(d.getFullYear(), d.getMonth(), 1));
          }
          if (unit === 'YEAR') {
            return formatOracleDate(d.getMonth() >= 6 ? new Date(d.getFullYear() + 1, 0, 1) : new Date(d.getFullYear(), 0, 1));
          }
          return formatOracleDate(d);
        }
        const dec = Number(a1) || 0;
        const factor = Math.pow(10, dec);
        return Math.round((Number(a0) + Number.EPSILON) * factor) / factor;
      }
      case 'TRUNC':
      case 'TRUNCATE': {
        if (a0 == null) return null;
        if (typeof a0 === 'string' && Number.isNaN(Number(a0))) {
          const d = parseFlexibleDate(a0);
          if (!d) return null;
          const unit = String(a1 || 'DAY').toUpperCase();
          if (unit === 'MONTH') return formatOracleDate(new Date(d.getFullYear(), d.getMonth(), 1));
          if (unit === 'YEAR') return formatOracleDate(new Date(d.getFullYear(), 0, 1));
          return formatOracleDate(d);
        }
        const dec = Number(a1) || 0;
        const factor = Math.pow(10, dec);
        return Math.trunc(Number(a0) * factor) / factor;
      }
      case 'CEIL':
      case 'CEILING': return a0 == null ? null : Math.ceil(Number(a0));
      case 'FLOOR': return a0 == null ? null : Math.floor(Number(a0));
      case 'SQRT': return a0 == null ? null : Math.sqrt(Number(a0));
      case 'POWER':
      case 'POW': return a0 == null || a1 == null ? null : Math.pow(Number(a0), Number(a1));
      case 'SIGN': return a0 == null ? null : Math.sign(Number(a0));
      case 'RAND': return Math.random();
      case 'MOD': {
        if (a0 == null || a1 == null) return null;
        const m = Number(a0);
        const n = Number(a1);
        return n === 0 ? m : m % n;
      }
      case 'COALESCE':
      case 'IFNULL':
      case 'ISNULL':
      case 'NVL': return args.find((v) => v !== null && v !== undefined) ?? null;
      case 'NVL2': return (a0 !== null && a0 !== undefined) ? a1 : a2;
      case 'DECODE': {
        for (let idx = 1; idx + 1 < args.length; idx += 2) {
          if (compareValues('=', a0, args[idx]) === true || (a0 == null && args[idx] == null)) {
            return args[idx + 1];
          }
        }
        return args.length % 2 === 0 ? args[args.length - 1] : null;
      }
      case 'NULLIF': return a0 === a1 ? null : a0;
      case 'IF':
      case 'IIF': return a0 ? a1 : a2;
      case 'NOW':
      case 'CURRENT_TIMESTAMP':
      case 'LOCALTIMESTAMP':
      case 'GETDATE': return formatLocalTimestamp(new Date());
      case 'SYSDATE': return formatOracleDate(new Date());
      case 'UTC_TIMESTAMP': return new Date().toISOString().slice(0, 19).replace('T', ' ');
      case 'CURRENT_DATE':
      case 'CURDATE': return formatLocalDate(new Date());
      case 'UTC_DATE': return new Date().toISOString().slice(0, 10);
      case 'CURRENT_TIME':
      case 'CURTIME':
      case 'LOCALTIME': return formatLocalTime(new Date());
      case 'UTC_TIME': return new Date().toISOString().slice(11, 19);
      case 'MONTHS_BETWEEN': {
        const d1 = parseFlexibleDate(a0);
        const d2 = parseFlexibleDate(a1);
        if (!d1 || !d2) return null;
        const diff = (d1.getFullYear() - d2.getFullYear()) * 12 + (d1.getMonth() - d2.getMonth()) + (d1.getDate() - d2.getDate()) / 31;
        return Number(diff.toFixed(6));
      }
      case 'ADD_MONTHS': {
        const d = parseFlexibleDate(a0);
        if (!d || a1 == null) return null;
        const res = new Date(d.getTime());
        const targetMonth = res.getMonth() + Number(a1);
        res.setMonth(targetMonth);
        return formatOracleDate(res);
      }
      case 'LAST_DAY': {
        const d = parseFlexibleDate(a0);
        if (!d) return null;
        return formatOracleDate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
      }
      case 'NEXT_DAY': {
        const d = parseFlexibleDate(a0);
        if (!d || !a1) return null;
        const target = String(a1).trim().toUpperCase();
        let targetIdx = DAY_NAMES_FULL.indexOf(target);
        if (targetIdx === -1) targetIdx = DAY_NAMES_SHORT.indexOf(target.slice(0, 3));
        if (targetIdx === -1) return null;
        let diff = (targetIdx - d.getDay() + 7) % 7;
        if (diff === 0) diff = 7;
        return formatOracleDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + diff));
      }
      case 'TO_CHAR': return formatToChar(a0, a1);
      case 'TO_DATE': {
        const d = parseFlexibleDate(a0);
        return d ? formatOracleDate(d) : null;
      }
      case 'TO_NUMBER': {
        if (a0 == null) return null;
        const cleaned = String(a0).replace(/[$,\s]/g, '');
        const n = Number(cleaned);
        return Number.isNaN(n) ? null : n;
      }
      case 'DATE': return a0 ? String(a0).slice(0, 10) : formatLocalDate(new Date());
      case 'TIME': return a0 ? (String(a0).slice(11, 19) || String(a0).slice(0, 8)) : formatLocalTime(new Date());
      case 'DATETIME':
      case 'TIMESTAMP': return a0 ? String(a0) : formatLocalTimestamp(new Date());
      case 'UUID': return generatePseudoUuid();
      case 'YEAR': {
        const d = parseFlexibleDate(a0);
        return d ? d.getFullYear() : new Date().getFullYear();
      }
      case 'MONTH': {
        const d = parseFlexibleDate(a0);
        return d ? d.getMonth() + 1 : new Date().getMonth() + 1;
      }
      case 'DAY': {
        const d = parseFlexibleDate(a0);
        return d ? d.getDate() : new Date().getDate();
      }
      case 'DATEDIFF': {
        const d1 = parseFlexibleDate(a0);
        const d2 = parseFlexibleDate(a1);
        if (!d1 || !d2) return null;
        return Math.round((d1.getTime() - d2.getTime()) / (1000 * 60 * 60 * 24));
      }
      default: return a0 ?? null;
    }
  }

  function extractSubqueryTextFromExpr(expr, openParenIdx) {
    const balanced = extractBalancedParens(expr, openParenIdx);
    return {
      subSql: unwrapOuterParens(balanced.text),
      nextCharIdx: balanced.endIdx
    };
  }

  function evaluateExpr(exprStr, rowCtx, execCtx) {
    if (!exprStr || !exprStr.trim()) return true;
    const rawStr = exprStr.trim();

    // Tokenize while keeping character offsets for balanced subquery extraction
    const tokens = [];
    let i = 0;
    while (i < rawStr.length) {
      if (/\s/.test(rawStr[i])) {
        i++;
        continue;
      }
      if (rawStr.slice(i, i + 3) === '(+)') {
        tokens.push({ type: 'OUTER_JOIN', val: '(+)' });
        i += 3;
        continue;
      }
      if (rawStr[i] === '(') {
        const afterOpen = rawStr.slice(i + 1).trimStart();
        if (/^SELECT\b/i.test(afterOpen) && execCtx) {
          const { subSql, nextCharIdx } = extractSubqueryTextFromExpr(rawStr, i);
          tokens.push({ type: 'SUBQUERY', val: subSql });
          i = nextCharIdx;
          continue;
        }
        tokens.push({ type: 'PUNCT', val: '(' });
        i++;
        continue;
      }
      if (rawStr[i] === ')' || rawStr[i] === ',') {
        tokens.push({ type: 'PUNCT', val: rawStr[i] });
        i++;
        continue;
      }
      const twoChar = rawStr.slice(i, i + 2);
      if (['||', '!=', '<>', '>=', '<='].includes(twoChar)) {
        tokens.push({ type: 'OP', val: twoChar });
        i += 2;
        continue;
      }
      if (['=', '>', '<', '+', '-', '*', '/'].includes(rawStr[i])) {
        tokens.push({ type: 'OP', val: rawStr[i] });
        i++;
        continue;
      }
      if (rawStr[i] === "'" || rawStr[i] === '"') {
        const quote = rawStr[i];
        let str = '';
        i++;
        while (i < rawStr.length && rawStr[i] !== quote) {
          if (rawStr[i] === '\\' && i + 1 < rawStr.length) {
            str += rawStr[i + 1];
            i += 2;
          } else {
            str += rawStr[i];
            i++;
          }
        }
        i++;
        tokens.push({ type: quote === "'" ? 'STR' : 'DSTR', val: str });
        continue;
      }
      if (/^\d+(\.\d+)?/.test(rawStr.slice(i))) {
        const numMatch = rawStr.slice(i).match(/^\d+(\.\d+)?/);
        tokens.push({ type: 'NUM', val: Number(numMatch[0]) });
        i += numMatch[0].length;
        continue;
      }
      const wordMatch = rawStr.slice(i).match(/^[`"\[]?[\w\u0600-\u06FF]+(?:\.[`"\[]?[\w\u0600-\u06FF*]+[`"\]]?)?[`"\]]?/);
      if (wordMatch) {
        const rawTok = wordMatch[0];
        const cleanVal = rawTok.includes('.')
          ? rawTok.split('.').map(unquoteIdent).join('.')
          : unquoteIdent(rawTok);
        tokens.push({ type: 'WORD', val: cleanVal });
        i += rawTok.length;
        continue;
      }
      i++;
    }

    if (tokens.length === 0) return true;
    let pos = 0;

    function peek(offset = 0) { return tokens[pos + offset]; }
    function consume() { return tokens[pos++]; }

    function runSubquery(subSql) {
      if (!execCtx) return { resultColumns: [], resultRows: [] };
      const res = evaluateSelectQuery(subSql, execCtx);
      return res && res.type === 'SELECT' ? res : { resultColumns: [], resultRows: [] };
    }

    function parseOr() {
      let left = parseAnd();
      while (peek() && peek().type === 'WORD' && /^OR$/i.test(peek().val)) {
        consume();
        const right = parseAnd();
        left = sqlOr(left, right);
      }
      return left;
    }

    function parseAnd() {
      let left = parseNot();
      while (peek() && peek().type === 'WORD' && /^AND$/i.test(peek().val)) {
        consume();
        const right = parseNot();
        left = sqlAnd(left, right);
      }
      return left;
    }

    function parseNot() {
      if (peek() && peek().type === 'WORD' && /^NOT$/i.test(peek().val)) {
        consume();
        return sqlNot(parseComparison());
      }
      return parseComparison();
    }

    function parseTupleIn() {
      // Detect tuple (a, b, ...) [NOT] IN (SELECT ...)
      if (peek() && peek().type === 'PUNCT' && peek().val === '(') {
        let scan = pos + 1;
        let depth = 1;
        let hasTopComma = false;
        while (scan < tokens.length && depth > 0) {
          if (tokens[scan].type === 'PUNCT' && tokens[scan].val === '(') depth++;
          else if (tokens[scan].type === 'PUNCT' && tokens[scan].val === ')') depth--;
          else if (tokens[scan].type === 'PUNCT' && tokens[scan].val === ',' && depth === 1) hasTopComma = true;
          scan++;
        }
        if (hasTopComma && depth === 0) {
          const afterTuple = tokens[scan];
          const isNegatedIn = afterTuple && afterTuple.type === 'WORD' && /^NOT$/i.test(afterTuple.val) &&
            tokens[scan + 1] && tokens[scan + 1].type === 'WORD' && /^IN$/i.test(tokens[scan + 1].val);
          const isDirectIn = afterTuple && afterTuple.type === 'WORD' && /^IN$/i.test(afterTuple.val);
          if (isNegatedIn || isDirectIn) {
            consume(); // '('
            const tupleVals = [];
            while (peek() && !(peek().type === 'PUNCT' && peek().val === ')')) {
              tupleVals.push(parseConcat());
              if (peek() && peek().type === 'PUNCT' && peek().val === ',') consume();
            }
            if (peek() && peek().type === 'PUNCT' && peek().val === ')') consume();
            let negate = false;
            if (peek() && peek().type === 'WORD' && /^NOT$/i.test(peek().val)) {
              consume();
              negate = true;
            }
            if (peek() && peek().type === 'WORD' && /^IN$/i.test(peek().val)) consume();
            let matched = false;
            if (peek() && peek().type === 'SUBQUERY') {
              const sub = runSubquery(consume().val);
              matched = sub.resultRows.some((sr) => {
                return tupleVals.every((tv, idx) => {
                  const colKey = sub.resultColumns[idx];
                  return colKey !== undefined && compareValues('=', tv, sr[colKey]) === true;
                });
              });
            }
            return { handled: true, value: negate ? !matched : matched };
          }
        }
      }
      return { handled: false };
    }

    function parseComparison() {
      const tupleCheck = parseTupleIn();
      if (tupleCheck.handled) return tupleCheck.value;

      const leftVal = parseConcat();
      const next = peek();
      if (!next) return leftVal;

      // IS [NOT] NULL
      if (next.type === 'WORD' && /^IS$/i.test(next.val)) {
        consume();
        let negate = false;
        if (peek() && peek().type === 'WORD' && /^NOT$/i.test(peek().val)) {
          consume();
          negate = true;
        }
        if (peek() && peek().type === 'WORD' && /^NULL$/i.test(peek().val)) {
          consume();
          const isNull = leftVal === null || leftVal === undefined;
          return negate ? !isNull : isNull;
        }
        return false;
      }

      // Check optional NOT prefix for IN / BETWEEN / LIKE
      if (next.type === 'WORD' && /^NOT$/i.test(next.val)) {
        const afterNot = peek(1);
        if (afterNot && afterNot.type === 'WORD' && /^(IN|BETWEEN|LIKE)$/i.test(afterNot.val)) {
          consume(); // NOT
          return sqlNot(parseRightCondition(leftVal));
        }
      }

      if (next.type === 'WORD' && /^(IN|BETWEEN|LIKE)$/i.test(next.val)) {
        return parseRightCondition(leftVal);
      }

      // Binary comparison (=, !=, <>, >, <, >=, <=) with optional ANY / SOME / ALL
      if (next.type === 'OP' && ['=', '!=', '<>', '>', '<', '>=', '<='].includes(next.val)) {
        const op = consume().val;
        if (peek() && peek().type === 'WORD' && /^(ANY|SOME|ALL)$/i.test(peek().val)) {
          const quantifier = consume().val.toUpperCase();
          if (peek() && peek().type === 'SUBQUERY') {
            const sub = runSubquery(consume().val);
            const firstCol = sub.resultColumns[0];
            const list = sub.resultRows.map((r) => (firstCol ? r[firstCol] : null));
            if (list.length === 0) return quantifier === 'ALL';
            if (quantifier === 'ALL') {
              return list.every((item) => compareValues(op, leftVal, item) === true);
            }
            return list.some((item) => compareValues(op, leftVal, item) === true);
          }
        }
        if (!peek()) return true;
        const rightVal = parseConcat();
        return compareValues(op, leftVal, rightVal);
      }

      return leftVal;
    }

    function parseRightCondition(leftVal) {
      const kw = consume().val.toUpperCase();

      if (kw === 'IN') {
        if (peek() && peek().type === 'SUBQUERY') {
          const sub = runSubquery(consume().val);
          const firstCol = sub.resultColumns[0];
          const list = sub.resultRows.map((r) => (firstCol ? r[firstCol] : null));
          if (leftVal === null || leftVal === undefined) return false;
          return list.some((v) => compareValues('=', leftVal, v) === true);
        }
        if (peek() && peek().type === 'PUNCT' && peek().val === '(') consume();
        const list = [];
        while (peek() && !(peek().type === 'PUNCT' && peek().val === ')')) {
          list.push(parseConcat());
          if (peek() && peek().type === 'PUNCT' && peek().val === ',') consume();
        }
        if (peek() && peek().type === 'PUNCT' && peek().val === ')') consume();
        if (leftVal === null || leftVal === undefined) return false;
        return list.some((v) => compareValues('=', leftVal, v) === true);
      }

      if (kw === 'LIKE') {
        const patVal = parseConcat();
        if (leftVal === null || leftVal === undefined || patVal === null || patVal === undefined) return null;
        const pat = String(patVal);
        const regexStr = '^' + pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$';
        return new RegExp(regexStr, 'i').test(String(leftVal));
      }

      if (kw === 'BETWEEN') {
        const low = parseConcat();
        if (peek() && peek().type === 'WORD' && /^AND$/i.test(peek().val)) consume();
        const high = parseConcat();
        const geLow = compareValues('>=', leftVal, low);
        const leHigh = compareValues('<=', leftVal, high);
        return sqlAnd(geLow, leHigh);
      }

      return false;
    }

    function parseConcat() {
      let left = parseAddSub();
      while (peek() && peek().type === 'OP' && peek().val === '||') {
        consume();
        const right = parseAddSub();
        left = `${left == null ? '' : String(left)}${right == null ? '' : String(right)}`;
      }
      return left;
    }

    function parseAddSub() {
      let left = parseMulDiv();
      while (peek() && peek().type === 'OP' && (peek().val === '+' || peek().val === '-')) {
        const op = consume().val;
        const right = parseMulDiv();
        if (left === null || left === undefined || right === null || right === undefined) {
          left = null;
        } else {
          const nL = Number(left);
          const nR = Number(right);
          if (!Number.isNaN(nL) && !Number.isNaN(nR) && left !== '' && right !== '') {
            left = op === '+' ? nL + nR : nL - nR;
          } else {
            const dL = parseFlexibleDate(left);
            if (dL && !Number.isNaN(nR)) {
              const delta = op === '+' ? nR : -nR;
              left = formatOracleDate(new Date(dL.getFullYear(), dL.getMonth(), dL.getDate() + delta));
            } else {
              left = null;
            }
          }
        }
      }
      return left;
    }

    function parseMulDiv() {
      let left = parseUnary();
      while (peek() && peek().type === 'OP' && (peek().val === '*' || peek().val === '/')) {
        const op = consume().val;
        const right = parseUnary();
        if (left === null || left === undefined || right === null || right === undefined) {
          left = null;
        } else {
          const nL = Number(left);
          const nR = Number(right);
          if (Number.isNaN(nL) || Number.isNaN(nR)) {
            left = null;
          } else if (op === '*') {
            left = nL * nR;
          } else {
            left = nR === 0 ? null : nL / nR;
          }
        }
      }
      return left;
    }

    function parseUnary() {
      const tok = peek();
      if (tok && tok.type === 'OP' && (tok.val === '+' || tok.val === '-')) {
        const op = consume().val;
        const v = parseUnary();
        if (v === null || v === undefined) return null;
        return op === '-' ? -Number(v) : Number(v);
      }
      if (tok && tok.type === 'WORD' && /^EXISTS$/i.test(tok.val)) {
        consume();
        if (peek() && peek().type === 'SUBQUERY') {
          const sub = runSubquery(consume().val);
          return sub.resultRows.length > 0;
        }
        return false;
      }
      return parsePrimary();
    }

    function parsePrimary() {
      const tok = peek();
      if (!tok) return null;

      if (tok.type === 'SUBQUERY') {
        const sub = runSubquery(consume().val);
        if (sub.resultRows.length === 0) return null;
        const firstCol = sub.resultColumns[0];
        return firstCol !== undefined ? sub.resultRows[0][firstCol] : null;
      }

      if (tok.type === 'PUNCT' && tok.val === '(') {
        consume();
        const res = parseOr();
        if (peek() && peek().type === 'PUNCT' && peek().val === ')') consume();
        return res;
      }

      if (tok.type === 'STR' || tok.type === 'NUM') {
        consume();
        return tok.val;
      }

      if (tok.type === 'DSTR') {
        consume();
        const rv = resolveFromRowCtx(tok.val, rowCtx);
        return rv !== undefined ? rv : tok.val;
      }

      if (tok.type === 'WORD') {
        const word = consume().val;

        // CASE [base] WHEN cond THEN res ... [ELSE def] END
        if (/^CASE$/i.test(word)) {
          let hasBase = false;
          let baseVal = null;
          if (peek() && !(peek().type === 'WORD' && /^WHEN$/i.test(peek().val))) {
            hasBase = true;
            baseVal = parseConcat();
          }
          let result = null;
          let matched = false;
          while (peek() && peek().type === 'WORD' && /^WHEN$/i.test(peek().val)) {
            consume(); // WHEN
            const condVal = hasBase ? compareValues('=', baseVal, parseConcat()) : parseOr();
            if (peek() && peek().type === 'WORD' && /^THEN$/i.test(peek().val)) consume();
            const thenVal = parseOr();
            if (!matched && condVal === true) {
              result = thenVal;
              matched = true;
            }
          }
          if (peek() && peek().type === 'WORD' && /^ELSE$/i.test(peek().val)) {
            consume();
            const elseVal = parseOr();
            if (!matched) result = elseVal;
          }
          if (peek() && peek().type === 'WORD' && /^END$/i.test(peek().val)) consume();
          return result;
        }

        // Function call: WORD '(' ... ')'
        if (peek() && peek().type === 'PUNCT' && peek().val === '(') {
          // Check precomputed aggregate value when evaluating grouped rows
          const rawFnStartPos = pos - 1;
          consume(); // '('
          const upperFn = word.toUpperCase();

          // Special TRIM syntax: TRIM([LEADING|TRAILING|BOTH] [char] FROM str)
          if (upperFn === 'TRIM') {
            let mode = 'BOTH';
            let trimChar = ' ';
            if (peek() && peek().type === 'WORD' && /^(LEADING|TRAILING|BOTH)$/i.test(peek().val)) {
              mode = consume().val.toUpperCase();
            }
            if (peek() && peek().type === 'WORD' && /^FROM$/i.test(peek().val)) {
              consume();
              const target = parseConcat();
              if (peek() && peek().type === 'PUNCT' && peek().val === ')') consume();
              return evalScalarFunction('TRIM', [target, trimChar, mode]);
            }
            const firstArg = parseConcat();
            if (peek() && peek().type === 'WORD' && /^FROM$/i.test(peek().val)) {
              consume();
              trimChar = firstArg == null ? ' ' : String(firstArg);
              const target = parseConcat();
              if (peek() && peek().type === 'PUNCT' && peek().val === ')') consume();
              return evalScalarFunction('TRIM', [target, trimChar, mode]);
            }
            if (peek() && peek().type === 'PUNCT' && peek().val === ')') consume();
            return evalScalarFunction('TRIM', [firstArg]);
          }

          // Special CAST(expr AS type)
          if (upperFn === 'CAST') {
            const val = parseConcat();
            if (peek() && peek().type === 'WORD' && /^AS$/i.test(peek().val)) {
              consume();
              const targetType = peek() ? consume().val.toUpperCase() : '';
              if (peek() && peek().type === 'PUNCT' && peek().val === '(') {
                while (peek() && !(peek().type === 'PUNCT' && peek().val === ')')) consume();
                if (peek()) consume();
              }
              if (peek() && peek().type === 'PUNCT' && peek().val === ')') consume();
              if (/INT|NUMBER|DECIMAL|FLOAT|NUMERIC/.test(targetType)) return Number(val);
              return val == null ? null : String(val);
            }
            if (peek() && peek().type === 'PUNCT' && peek().val === ')') consume();
            return val;
          }

          // Special EXTRACT(part FROM date)
          if (upperFn === 'EXTRACT') {
            const part = peek() ? consume().val.toUpperCase() : 'YEAR';
            if (peek() && peek().type === 'WORD' && /^FROM$/i.test(peek().val)) consume();
            const dVal = parseConcat();
            if (peek() && peek().type === 'PUNCT' && peek().val === ')') consume();
            const d = parseFlexibleDate(dVal);
            if (!d) return null;
            if (part === 'YEAR') return d.getFullYear();
            if (part === 'MONTH') return d.getMonth() + 1;
            if (part === 'DAY') return d.getDate();
            return null;
          }

          // Check aggregate function in grouped row context
          if (AGGREGATE_FUNCTIONS.has(upperFn)) {
            let distinctFlag = false;
            if (peek() && peek().type === 'WORD' && /^DISTINCT$/i.test(peek().val)) {
              distinctFlag = true;
              consume();
            }
            let innerArgTokens = [];
            let dDepth = 1;
            while (peek() && dDepth > 0) {
              const t = consume();
              if (t.type === 'PUNCT' && t.val === '(') dDepth++;
              else if (t.type === 'PUNCT' && t.val === ')') {
                dDepth--;
                if (dDepth === 0) break;
              }
              innerArgTokens.push(t);
            }
            if (rowCtx && rowCtx.groupRows) {
              const argText = innerArgTokens.map((t) => (t.type === 'STR' ? `'${t.val}'` : t.val)).join(' ').trim();
              return computeAggregateOnRows(upperFn, argText, distinctFlag, rowCtx.groupRows, execCtx);
            }
            if (rowCtx && rowCtx.computed) {
              const argText = innerArgTokens.map((t) => t.val).join('');
              const keyGuess = `${upperFn}(${argText})`.toLowerCase();
              const foundKey = Object.keys(rowCtx.computed).find((k) => k.toLowerCase() === keyGuess);
              if (foundKey !== undefined) return rowCtx.computed[foundKey];
            }
            return null;
          }

          const args = [];
          while (peek() && !(peek().type === 'PUNCT' && peek().val === ')')) {
            args.push(parseOr());
            if (peek() && peek().type === 'PUNCT' && peek().val === ',') consume();
          }
          if (peek() && peek().type === 'PUNCT' && peek().val === ')') consume();
          void rawFnStartPos;
          return evalScalarFunction(word, args);
        }

        if (/^NULL$/i.test(word)) return null;
        if (/^TRUE$/i.test(word)) return true;
        if (/^FALSE$/i.test(word)) return false;
        if (isDynamicSqlExpr(word)) return evaluateDynamicExpr(word);

        const rv = resolveFromRowCtx(word, rowCtx);
        return rv !== undefined ? rv : null;
      }

      consume();
      return null;
    }

    try {
      return parseOr();
    } catch {
      return null;
    }
  }

  function evaluateWhere(whereExpr, rowCtx, execCtx) {
    if (!whereExpr || !whereExpr.trim()) return true;
    const res = evaluateExpr(whereExpr, rowCtx, execCtx);
    return res === true;
  }

  function computeAggregateOnRows(fn, argExpr, isDistinct, groupRows, execCtx) {
    if (fn === 'COUNT' && argExpr === '*') {
      return groupRows.length;
    }
    let vals = groupRows.map((rc) => evaluateExpr(argExpr, rc, execCtx));
    const nonNull = vals.filter((v) => v !== null && v !== undefined);
    if (isDistinct) {
      const seen = new Set();
      const uniq = [];
      for (const v of nonNull) {
        const k = String(v).toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          uniq.push(v);
        }
      }
      if (fn === 'COUNT') return uniq.length;
      vals = uniq;
    } else {
      vals = nonNull;
    }

    if (fn === 'COUNT') return vals.length;
    if (vals.length === 0) return null;

    if (fn === 'MIN' || fn === 'MAX') {
      const allNums = vals.every((v) => typeof v === 'number' || (!Number.isNaN(Number(v)) && v !== ''));
      if (allNums) {
        const nums = vals.map(Number);
        return fn === 'MIN' ? Math.min(...nums) : Math.max(...nums);
      }
      const sorted = [...vals].sort((a, b) => String(a).localeCompare(String(b)));
      return fn === 'MIN' ? sorted[0] : sorted[sorted.length - 1];
    }

    const nums = vals.map(Number).filter((n) => !Number.isNaN(n));
    if (nums.length === 0) return null;
    const sum = nums.reduce((a, b) => a + b, 0);
    if (fn === 'SUM') return Number(sum.toFixed(6));
    if (fn === 'AVG') return Number((sum / nums.length).toFixed(4));
    const mean = sum / nums.length;
    const variance = nums.reduce((acc, x) => acc + Math.pow(x - mean, 2), 0) / (nums.length > 1 ? nums.length - 1 : 1);
    if (fn === 'VARIANCE') return Number(variance.toFixed(4));
    if (fn === 'STDDEV') return Number(Math.sqrt(variance).toFixed(4));
    return null;
  }

  // ==================== DML: INSERT / UPDATE / DELETE ====================

  function extractTuplesWithOffsets(valuesStr, baseOffset) {
    const tuples = [];
    let i = 0;
    while (i < valuesStr.length) {
      if (valuesStr[i] === '(') {
        const tupleStart = i;
        const balanced = extractBalancedParens(valuesStr, i);
        if (balanced.text.endsWith(')')) {
          const tupleBody = balanced.text.slice(1, -1);
          const rawValues = splitTopLevelCommas(tupleBody);
          tuples.push({
            values: rawValues.map(parseValueOrDynamic),
            rawValues,
            start: baseOffset + tupleStart,
            end: baseOffset + balanced.endIdx
          });
        }
        i = balanced.endIdx;
      } else {
        i++;
      }
    }
    return tuples;
  }

  function validateRowConstraints(table, row, tables, skipDupForRowIndex) {
    for (const col of table.columns) {
      const v = row[col.name];
      if ((col.constraints.notNull || col.constraints.pk) && (v === null || v === undefined || v === '')) {
        return `العمود "${col.name}" لا يقبل قيمة فارغة (NOT NULL)`;
      }
      if ((col.constraints.pk || col.constraints.unique) && v !== null && v !== undefined) {
        const dup = table.rows.some((r, idx) =>
          idx !== skipDupForRowIndex && String(r[col.name]).toLowerCase() === String(v).toLowerCase()
        );
        if (dup) {
          return `قيمة مكررة (${v}) في العمود الفريد "${col.name}"`;
        }
      }
      if (col.constraints.fk && v !== null && v !== undefined) {
        const parentTbl = tables.get(col.constraints.fk.table.toLowerCase());
        if (parentTbl) {
          const targetCol = parentTbl.columns.find(
            (c) => c.name.toLowerCase() === col.constraints.fk.column.toLowerCase()
          );
          if (targetCol) {
            const existsInParent = parentTbl.rows.some(
              (r) => String(r[targetCol.name]).toLowerCase() === String(v).toLowerCase()
            );
            if (!existsInParent) {
              return `قيمة المفتاح الأجنبي (${v}) غير موجودة في ${parentTbl.name}.${targetCol.name}`;
            }
          }
        }
      }
      if (col.constraints.checkExpr && v !== null && v !== undefined) {
        const ok = evaluateWhere(col.constraints.checkExpr, row, { tables });
        if (!ok) {
          return `القيمة (${v}) في العمود "${col.name}" تخالف قيد CHECK (${col.constraints.checkExpr})`;
        }
      }
    }
    if (table.constraintDefs) {
      for (const def of table.constraintDefs) {
        if (def.type === 'C' && def.checkExpr) {
          const ok = evaluateWhere(def.checkExpr, row, { tables });
          if (!ok) {
            return `البيانات تخالف قيد CHECK (${def.checkExpr})`;
          }
        }
      }
    }
    return null;
  }

  function handleInsert(stmt, tables, errors, execCtx) {
    const stmtText = stmt.text;

    // Support INSERT INTO tbl [(cols)] SELECT ...
    const insertSelectMatch = stmtText.match(
      /^INSERT\s+INTO\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s*(?:\(([^)]*)\))?\s*(SELECT[\s\S]+)$/i
    );
    if (insertSelectMatch) {
      const tableName = unquoteIdent(insertSelectMatch[1]);
      const table = tables.get(tableName.toLowerCase());
      if (!table) {
        errors.push({
          ...findSpanInStmt(stmt, /^INSERT\s+INTO\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i, 1),
          message: `الجدول "${tableName}" غير موجود`
        });
        return { type: 'ERROR', message: `الجدول "${tableName}" غير موجود بعد` };
      }
      const specifiedCols = insertSelectMatch[2]
        ? splitTopLevelCommas(insertSelectMatch[2]).map(unquoteIdent)
        : table.columns.map((c) => c.name);
      const selectRes = evaluateSelectQuery(insertSelectMatch[3], { ...execCtx, tables });
      if (!selectRes || selectRes.type === 'ERROR') return selectRes;

      let insertedCount = 0;
      for (const srcRow of selectRes.resultRows) {
        const row = {};
        table.columns.forEach((col) => {
          row[col.name] = col.constraints.defaultValue !== undefined ? resolveColumnDefault(col) : null;
        });
        specifiedCols.forEach((colName, idx) => {
          const targetCol = table.columns.find((c) => c.name.toLowerCase() === colName.toLowerCase());
          const srcColKey = selectRes.resultColumns[idx];
          if (targetCol && srcColKey !== undefined) {
            row[targetCol.name] = srcRow[srcColKey];
          }
        });
        const err = validateRowConstraints(table, row, tables, -1);
        if (err) {
          errors.push({ ...findSpanInStmt(stmt, /^INSERT\b/i), message: err });
          continue;
        }
        table.rows.push(row);
        insertedCount++;
      }
      return { type: 'INSERT', tableName: table.name, insertedCount };
    }

    const match = stmtText.match(
      /^INSERT\s+INTO\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s*(?:\(([^)]*)\))?\s*VALUES\s*([\s\S]*)$/i
    );
    if (!match) {
      if (stmt.complete) {
        errors.push({
          ...findSpanInStmt(stmt, /^INSERT\b/i),
          message: 'صيغة INSERT غير مكتملة — مثال: INSERT INTO table (col) VALUES (val);'
        });
      }
      return null;
    }

    const tableName = unquoteIdent(match[1]);
    const table = tables.get(tableName.toLowerCase());
    if (!table) {
      errors.push({
        ...findSpanInStmt(stmt, /^INSERT\s+INTO\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i, 1),
        message: `الجدول "${tableName}" غير موجود`
      });
      return { type: 'ERROR', message: `الجدول "${tableName}" غير موجود بعد` };
    }

    const specifiedCols = match[2]
      ? splitTopLevelCommas(match[2]).map(unquoteIdent)
      : table.columns.map((c) => c.name);

    if (match[2]) {
      for (const colName of specifiedCols) {
        if (!table.columns.some((c) => c.name.toLowerCase() === colName.toLowerCase())) {
          const esc = colName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          errors.push({
            ...findSpanInStmt(stmt, new RegExp(`\\b(${esc})\\b`, 'i'), 1),
            message: `العمود "${colName}" غير موجود في جدول "${table.name}"`
          });
        }
      }
    }

    const valuesPart = match[3] || '';
    const valuesStartOffset = stmt.startOffset + stmtText.length - valuesPart.length;
    const tuples = extractTuplesWithOffsets(valuesPart, valuesStartOffset);
    let insertedCount = 0;

    for (const tuple of tuples) {
      const vals = tuple.values;
      if (vals.length !== specifiedCols.length) {
        errors.push({
          start: tuple.start,
          end: tuple.end,
          message: `عدد القيم (${vals.length}) لا يطابق عدد الأعمدة (${specifiedCols.length})`
        });
        continue;
      }

      const row = {};
      for (const col of table.columns) {
        if (col.constraints.defaultValue !== undefined) {
          row[col.name] = resolveColumnDefault(col);
        } else {
          row[col.name] = null;
        }
      }

      specifiedCols.forEach((colName, idx) => {
        const targetCol = table.columns.find((c) => c.name.toLowerCase() === colName.toLowerCase());
        if (targetCol && idx < vals.length) {
          const rawToken = (tuple.rawValues && tuple.rawValues[idx] !== undefined)
            ? tuple.rawValues[idx].trim()
            : '';
          if (/^DEFAULT$/i.test(rawToken)) {
            row[targetCol.name] = resolveColumnDefault(targetCol);
          } else {
            row[targetCol.name] = vals[idx];
          }
        }
      });

      for (const col of table.columns) {
        if (col.constraints.autoIncrement) {
          if (row[col.name] === null || row[col.name] === undefined) {
            const nextId = (table.autoIncCounters[col.name] || 0) + 1;
            table.autoIncCounters[col.name] = nextId;
            row[col.name] = nextId;
          } else if (typeof row[col.name] === 'number') {
            table.autoIncCounters[col.name] = Math.max(
              table.autoIncCounters[col.name] || 0,
              row[col.name]
            );
          }
        }
      }

      const constraintErr = validateRowConstraints(table, row, tables, -1);
      if (constraintErr) {
        errors.push({ start: tuple.start, end: tuple.end, message: constraintErr });
        continue;
      }

      table.rows.push(row);
      insertedCount++;
    }

    return { type: 'INSERT', tableName: table.name, insertedCount };
  }

  function splitWhereTopLevel(setAndWhere) {
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < setAndWhere.length; i++) {
      const ch = setAndWhere[i];
      if (!inDouble && ch === "'" && setAndWhere[i - 1] !== '\\') inSingle = !inSingle;
      else if (!inSingle && ch === '"' && setAndWhere[i - 1] !== '\\') inDouble = !inDouble;
      else if (!inSingle && !inDouble) {
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (depth === 0 && (i === 0 || /\s/.test(setAndWhere[i - 1]))) {
          const m = setAndWhere.slice(i).match(/^WHERE\b/i);
          if (m && /\s/.test(setAndWhere[i + 5] || '')) {
            return {
              setPart: setAndWhere.slice(0, i).trim(),
              wherePart: setAndWhere.slice(i + 5).trim()
            };
          }
        }
      }
    }
    return { setPart: setAndWhere.trim(), wherePart: '' };
  }

  function handleUpdate(stmtText, tables, execCtx) {
    const match = stmtText.match(
      /^UPDATE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+SET\s+([\s\S]+)$/i
    );
    if (!match) return null;
    const table = tables.get(unquoteIdent(match[1]).toLowerCase());
    if (!table) return null;

    const { setPart, wherePart } = splitWhereTopLevel(match[2]);
    const assignments = splitTopLevelCommas(setPart).map((part) => {
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) return null;
      const lhs = part.slice(0, eqIdx).trim();
      const rhs = part.slice(eqIdx + 1).trim();
      if (lhs.startsWith('(') && lhs.endsWith(')')) {
        const cols = splitTopLevelCommas(lhs.slice(1, -1)).map(unquoteIdent);
        return { isTuple: true, cols, rawVal: rhs };
      }
      return {
        isTuple: false,
        col: unquoteIdent(lhs),
        rawVal: rhs
      };
    }).filter(Boolean);

    let updated = 0;
    table.rows.forEach((row) => {
      const rowCtx = { sources: [{ alias: table.name, tableName: table.name, row }] };
      if (evaluateWhere(wherePart, rowCtx, { ...execCtx, tables })) {
        const assignedCols = new Set();
        assignments.forEach((a) => {
          if (a.isTuple) {
            const subSql = unwrapOuterParens(a.rawVal);
            const subRes = evaluateSelectQuery(subSql, { ...execCtx, tables });
            if (subRes && subRes.type === 'SELECT' && subRes.resultRows.length > 0) {
              const srcRow = subRes.resultRows[0];
              a.cols.forEach((colName, idx) => {
                const targetCol = table.columns.find((c) => c.name.toLowerCase() === colName.toLowerCase());
                const srcKey = subRes.resultColumns[idx];
                if (targetCol && srcKey !== undefined) {
                  assignedCols.add(targetCol.name.toLowerCase());
                  row[targetCol.name] = srcRow[srcKey];
                }
              });
            }
          } else {
            const targetCol = table.columns.find((c) => c.name.toLowerCase() === a.col.toLowerCase());
            if (targetCol) {
              assignedCols.add(targetCol.name.toLowerCase());
              if (/^DEFAULT$/i.test(a.rawVal)) {
                row[targetCol.name] = resolveColumnDefault(targetCol);
              } else {
                row[targetCol.name] = evaluateExpr(a.rawVal, rowCtx, { ...execCtx, tables });
              }
            }
          }
        });
        table.columns.forEach((col) => {
          if (col.constraints.onUpdateDynamic && !assignedCols.has(col.name.toLowerCase())) {
            row[col.name] = evaluateDynamicExpr(col.constraints.onUpdateDynamic);
          }
        });
        updated++;
      }
    });
    return { type: 'UPDATE', tableName: table.name, updated };
  }

  function hasChildReference(parentTable, row, tables, selfRemainingRows) {
    for (const childTbl of tables.values()) {
      const rowsToCheck = childTbl === parentTable && selfRemainingRows ? selfRemainingRows : childTbl.rows;
      for (const col of childTbl.columns) {
        if (!col.constraints.fk) continue;
        if (col.constraints.fk.table.toLowerCase() !== parentTable.name.toLowerCase()) continue;
        const parentCol = parentTable.columns.find(
          (c) => c.name.toLowerCase() === col.constraints.fk.column.toLowerCase()
        );
        if (!parentCol) continue;
        const pVal = row[parentCol.name];
        if (pVal === null || pVal === undefined) continue;
        const used = rowsToCheck.some(
          (cr) => cr[col.name] !== null && cr[col.name] !== undefined &&
            String(cr[col.name]).toLowerCase() === String(pVal).toLowerCase()
        );
        if (used) {
          return childTbl.name;
        }
      }
    }
    return null;
  }

  function handleDelete(stmt, tables, errors, execCtx) {
    const stmtText = stmt.text;
    const match = stmtText.match(
      /^DELETE\s+(?:FROM\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)(?:\s+WHERE\s+([\s\S]+))?$/i
    );
    if (!match) return null;
    const table = tables.get(unquoteIdent(match[1]).toLowerCase());
    if (!table) return null;

    const whereClause = match[2] || '';
    const toDeleteIndices = new Set();
    table.rows.forEach((row, idx) => {
      const rowCtx = { sources: [{ alias: table.name, tableName: table.name, row }] };
      if (!whereClause.trim() || evaluateWhere(whereClause, rowCtx, { ...execCtx, tables })) {
        toDeleteIndices.add(idx);
      }
    });

    const remainingSelfRows = table.rows.filter((_, idx) => !toDeleteIndices.has(idx));
    const keptRows = [];
    let fkViolationChild = null;

    table.rows.forEach((row, idx) => {
      if (toDeleteIndices.has(idx)) {
        const refChild = hasChildReference(table, row, tables, remainingSelfRows);
        if (refChild) {
          fkViolationChild = refChild;
          keptRows.push(row);
        }
      } else {
        keptRows.push(row);
      }
    });

    table.rows = keptRows;
    if (fkViolationChild) {
      const msg = `لا يمكن حذف السجل لأنه مرتبط بمفتاح أجنبي في جدول "${fkViolationChild}" (ORA-02292)`;
      if (errors) {
        errors.push({ ...findSpanInStmt(stmt, /^DELETE\b/i), message: msg });
      }
      return { type: 'ERROR', message: msg };
    }
    return { type: 'DELETE', tableName: table.name };
  }

  // ==================== SELECT Query Engine (Joins, Group By, Having, Order By, Subqueries, Virtual Tables) ====================

  function splitSelectClauses(stmtText) {
    const clauses = {
      select: '',
      distinct: false,
      from: '',
      where: '',
      groupBy: '',
      having: '',
      orderBy: '',
      limit: ''
    };

    const markers = [];
    let depth = 0;
    let inSingle = false;
    let inDouble = false;

    for (let i = 0; i < stmtText.length; i++) {
      const ch = stmtText[i];
      if (!inDouble && ch === "'" && stmtText[i - 1] !== '\\') inSingle = !inSingle;
      else if (!inSingle && ch === '"' && stmtText[i - 1] !== '\\') inDouble = !inDouble;
      else if (!inSingle && !inDouble) {
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (depth === 0 && (i === 0 || /\s/.test(stmtText[i - 1]))) {
          const slice = stmtText.slice(i);
          let kwMatch;
          if (i === 0 && (kwMatch = slice.match(/^SELECT\b/i))) {
            markers.push({ type: 'SELECT', start: i, end: i + kwMatch[0].length });
          } else if ((kwMatch = slice.match(/^FROM\b/i))) {
            markers.push({ type: 'FROM', start: i, end: i + kwMatch[0].length });
          } else if ((kwMatch = slice.match(/^WHERE\b/i))) {
            markers.push({ type: 'WHERE', start: i, end: i + kwMatch[0].length });
          } else if ((kwMatch = slice.match(/^GROUP\s+BY\b/i))) {
            markers.push({ type: 'GROUP_BY', start: i, end: i + kwMatch[0].length });
          } else if ((kwMatch = slice.match(/^HAVING\b/i))) {
            markers.push({ type: 'HAVING', start: i, end: i + kwMatch[0].length });
          } else if ((kwMatch = slice.match(/^ORDER\s+BY\b/i))) {
            markers.push({ type: 'ORDER_BY', start: i, end: i + kwMatch[0].length });
          } else if ((kwMatch = slice.match(/^LIMIT\b/i))) {
            markers.push({ type: 'LIMIT', start: i, end: i + kwMatch[0].length });
          }
        }
      }
    }

    const selectMarker = markers.find((m) => m.type === 'SELECT');
    const fromMarker = markers.find((m) => m.type === 'FROM');
    if (!selectMarker || !fromMarker) return null;

    for (let idx = 0; idx < markers.length; idx++) {
      const cur = markers[idx];
      const next = markers[idx + 1];
      const val = stmtText.slice(cur.end, next ? next.start : stmtText.length).trim();
      if (cur.type === 'SELECT') {
        if (/^DISTINCT\b/i.test(val)) {
          clauses.distinct = true;
          clauses.select = val.replace(/^DISTINCT\s+/i, '').trim();
        } else {
          clauses.select = val;
        }
      } else if (cur.type === 'FROM') clauses.from = val;
      else if (cur.type === 'WHERE') clauses.where = val;
      else if (cur.type === 'GROUP_BY') clauses.groupBy = val;
      else if (cur.type === 'HAVING') clauses.having = val;
      else if (cur.type === 'ORDER_BY') clauses.orderBy = val;
      else if (cur.type === 'LIMIT') clauses.limit = val;
    }
    return clauses;
  }

  function getVirtualTable(tableName, execCtx) {
    const up = tableName.toUpperCase();
    const tables = execCtx && execCtx.tables ? execCtx.tables : new Map();

    if (up === 'DUAL') {
      return {
        name: 'DUAL',
        isVirtual: true,
        columns: [{ name: 'DUMMY', type: 'VARCHAR2(1)', constraints: {} }],
        rows: [{ DUMMY: 'X' }]
      };
    }

    if (up === 'USER_TABLES' || up === 'USER_CATALOG') {
      const rows = Array.from(tables.values()).map((t) => ({
        TABLE_NAME: t.name.toUpperCase(),
        TABLE_TYPE: 'TABLE',
        NUM_ROWS: t.rows.length
      }));
      return {
        name: up,
        isVirtual: true,
        columns: [
          { name: 'TABLE_NAME', type: 'VARCHAR2(30)', constraints: {} },
          { name: 'TABLE_TYPE', type: 'VARCHAR2(11)', constraints: {} },
          { name: 'NUM_ROWS', type: 'NUMBER', constraints: {} }
        ],
        rows
      };
    }

    if (up === 'USER_OBJECTS') {
      const rows = Array.from(tables.values()).map((t) => ({
        OBJECT_NAME: t.name.toUpperCase(),
        OBJECT_TYPE: 'TABLE',
        STATUS: 'VALID'
      }));
      return {
        name: up,
        isVirtual: true,
        columns: [
          { name: 'OBJECT_NAME', type: 'VARCHAR2(30)', constraints: {} },
          { name: 'OBJECT_TYPE', type: 'VARCHAR2(19)', constraints: {} },
          { name: 'STATUS', type: 'VARCHAR2(7)', constraints: {} }
        ],
        rows
      };
    }

    if (up === 'USER_CONSTRAINTS') {
      const rows = [];
      for (const t of tables.values()) {
        for (const def of (t.constraintDefs || [])) {
          rows.push({
            CONSTRAINT_NAME: def.name.toUpperCase(),
            CONSTRAINT_TYPE: def.type,
            TABLE_NAME: t.name.toUpperCase()
          });
        }
      }
      return {
        name: up,
        isVirtual: true,
        columns: [
          { name: 'CONSTRAINT_NAME', type: 'VARCHAR2(30)', constraints: {} },
          { name: 'CONSTRAINT_TYPE', type: 'VARCHAR2(1)', constraints: {} },
          { name: 'TABLE_NAME', type: 'VARCHAR2(30)', constraints: {} }
        ],
        rows
      };
    }

    if (up === 'USER_CONS_COLUMNS' || up === 'USER_CONS_COLUMN') {
      const rows = [];
      for (const t of tables.values()) {
        for (const def of (t.constraintDefs || [])) {
          (def.columns || []).forEach((cn, idx) => {
            rows.push({
              CONSTRAINT_NAME: def.name.toUpperCase(),
              TABLE_NAME: t.name.toUpperCase(),
              COLUMN_NAME: cn.toUpperCase(),
              POSITION: idx + 1
            });
          });
        }
      }
      return {
        name: up,
        isVirtual: true,
        columns: [
          { name: 'CONSTRAINT_NAME', type: 'VARCHAR2(30)', constraints: {} },
          { name: 'TABLE_NAME', type: 'VARCHAR2(30)', constraints: {} },
          { name: 'COLUMN_NAME', type: 'VARCHAR2(30)', constraints: {} },
          { name: 'POSITION', type: 'NUMBER', constraints: {} }
        ],
        rows
      };
    }

    return null;
  }

  function resolveTableRef(rawName, execCtx) {
    if (!rawName) return null;
    if (rawName.includes('.')) {
      const parts = rawName.split('.');
      const dbName = unquoteIdent(parts[0]);
      const tblName = unquoteIdent(parts.slice(1).join('.'));
      const db = execCtx && execCtx.databases ? execCtx.databases.get(dbName.toLowerCase()) : null;
      if (db && db.tables) {
        return {
          tableObj: db.tables.get(tblName.toLowerCase()) || null,
          dbName: db.name
        };
      }
      return { tableObj: null, dbName };
    }
    const clean = unquoteIdent(rawName);
    const tbl = (execCtx && execCtx.tables && execCtx.tables.get(clean.toLowerCase())) || getVirtualTable(clean, execCtx);
    return { tableObj: tbl || null, dbName: execCtx ? execCtx.activeDbName : null };
  }

  function parseFromItem(itemStr, execCtx) {
    const s = itemStr.trim();
    if (s.startsWith('(')) {
      const bal = extractBalancedParens(s, 0);
      const subSql = unwrapOuterParens(bal.text);
      const rest = s.slice(bal.endIdx).trim();
      const aliasMatch = rest.match(/^(?:AS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)$/i);
      const alias = aliasMatch ? unquoteIdent(aliasMatch[1]) : 'sub';
      const subRes = evaluateSelectQuery(subSql, execCtx);
      const cols = subRes && subRes.type === 'SELECT' ? subRes.resultColumns.map((c) => ({ name: c, type: '', constraints: {} })) : [];
      const rows = subRes && subRes.type === 'SELECT' ? subRes.resultRows : [];
      return {
        alias,
        tableName: alias,
        isVirtual: true,
        tableObj: { name: alias, columns: cols, rows, isVirtual: true }
      };
    }

    const m = s.match(/^([`"\[]?[\w\u0600-\u06FF]+[`"\]]?(?:\.[`"\[]?[\w\u0600-\u06FF]+[`"\]]?)?)(?:\s+(?:AS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?))?$/i);
    if (!m) return null;
    const rawRef = m[1];
    const cleanShort = unquoteIdent(rawRef.includes('.') ? rawRef.split('.').pop() : rawRef);
    const alias = m[2] ? unquoteIdent(m[2]) : cleanShort;
    const resolved = resolveTableRef(rawRef, execCtx);
    const tbl = resolved ? resolved.tableObj : null;
    if (!tbl) {
      return { missingTableName: cleanShort, alias, tableName: cleanShort };
    }
    return {
      alias,
      tableName: tbl.name,
      dbName: resolved.dbName || null,
      isVirtual: Boolean(tbl.isVirtual),
      tableObj: tbl
    };
  }

  function parseFromClause(fromText, execCtx) {
    // Check if ANSI JOIN is used at depth 0
    const joinTokens = [];
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < fromText.length; i++) {
      const ch = fromText[i];
      if (!inDouble && ch === "'" && fromText[i - 1] !== '\\') inSingle = !inSingle;
      else if (!inSingle && ch === '"' && fromText[i - 1] !== '\\') inDouble = !inDouble;
      else if (!inSingle && !inDouble) {
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (depth === 0 && (i === 0 || /\s/.test(fromText[i - 1]))) {
          const jm = fromText.slice(i).match(/^((?:INNER|LEFT(?:\s+OUTER)?|RIGHT(?:\s+OUTER)?|CROSS)\s+JOIN|JOIN)\b/i);
          if (jm) {
            joinTokens.push({ start: i, end: i + jm[0].length, kind: jm[1].toUpperCase().replace(/\s+/g, ' ') });
          }
        }
      }
    }

    if (joinTokens.length === 0) {
      const rawItems = splitTopLevelCommas(fromText);
      const sources = [];
      for (const item of rawItems) {
        const parsed = parseFromItem(item, execCtx);
        if (!parsed) return { error: 'صيغة FROM غير صالحة' };
        if (parsed.missingTableName) return { missingTableName: parsed.missingTableName };
        sources.push(parsed);
      }
      return { mode: 'COMMA', sources };
    }

    // ANSI JOIN parsing
    const baseStr = fromText.slice(0, joinTokens[0].start).trim();
    const baseSrc = parseFromItem(baseStr, execCtx);
    if (!baseSrc) return { error: 'صيغة FROM غير صالحة' };
    if (baseSrc.missingTableName) return { missingTableName: baseSrc.missingTableName };

    const joins = [];
    for (let idx = 0; idx < joinTokens.length; idx++) {
      const cur = joinTokens[idx];
      const next = joinTokens[idx + 1];
      const seg = fromText.slice(cur.end, next ? next.start : fromText.length).trim();

      // Split segment on top-level ON
      let onIdx = -1;
      let d = 0, sQ = false, dQ = false;
      for (let k = 0; k < seg.length; k++) {
        const c = seg[k];
        if (!dQ && c === "'" && seg[k - 1] !== '\\') sQ = !sQ;
        else if (!sQ && c === '"' && seg[k - 1] !== '\\') dQ = !dQ;
        else if (!sQ && !dQ) {
          if (c === '(') d++;
          else if (c === ')') d = Math.max(0, d - 1);
          else if (d === 0 && /\s/.test(seg[k - 1] || '') && /^ON\b/i.test(seg.slice(k)) && /\s/.test(seg[k + 2] || '')) {
            onIdx = k;
            break;
          }
        }
      }
      const tblPart = onIdx !== -1 ? seg.slice(0, onIdx).trim() : seg;
      const onCond = onIdx !== -1 ? seg.slice(onIdx + 2).trim() : '';
      const targetSrc = parseFromItem(tblPart, execCtx);
      if (!targetSrc) return { error: 'صيغة JOIN غير صالحة' };
      if (targetSrc.missingTableName) return { missingTableName: targetSrc.missingTableName };
      joins.push({ kind: cur.kind, source: targetSrc, onCond });
    }

    return { mode: 'ANSI', sources: [baseSrc, ...joins.map((j) => j.source)], baseSrc, joins };
  }

  function extractOracleOuterJoin(whereClause) {
    if (!whereClause || !whereClause.includes('(+)')) return null;
    // Match "a.col(+) = b.col" or "a.col = b.col(+)"
    const m = whereClause.match(
      /([`"\[]?[\w\u0600-\u06FF.]+\+?[`"\]]?(?:\(\+\))?)\s*=\s*([`"\[]?[\w\u0600-\u06FF.]+\+?[`"\]]?(?:\(\+\))?)/i
    );
    if (!m) return null;
    const leftRaw = m[1];
    const rightRaw = m[2];
    const leftHasPlus = leftRaw.includes('(+)');
    const rightHasPlus = rightRaw.includes('(+)');
    if (leftHasPlus === rightHasPlus) return null;

    const leftExpr = leftRaw.replace(/\(\+\)/g, '').trim();
    const rightExpr = rightRaw.replace(/\(\+\)/g, '').trim();
    const outerTargetAlias = (leftHasPlus ? leftExpr : rightExpr).split('.')[0].toLowerCase();

    // Remove this condition (and any leading/trailing AND) from remaining WHERE
    let restWhere = (whereClause.slice(0, m.index) + ' ' + whereClause.slice(m.index + m[0].length)).trim();
    restWhere = restWhere.replace(/^\bAND\b\s*/i, '').replace(/\s*\bAND\b$/i, '').replace(/\bAND\s+AND\b/gi, 'AND').trim();

    return {
      leftExpr,
      rightExpr,
      outerTargetAlias,
      restWhere
    };
  }

  function parseSelectItem(itemStr) {
    const s = itemStr.trim();
    if (s === '*' || /\.\*$/.test(s)) {
      return { isWildcard: true, raw: s, expr: s, label: s };
    }
    // Find top-level AS alias OR trailing unquoted/quoted alias after expr
    let depth = 0, inSingle = false, inDouble = false;
    let asIdx = -1;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (!inDouble && ch === "'" && s[i - 1] !== '\\') inSingle = !inSingle;
      else if (!inSingle && ch === '"' && s[i - 1] !== '\\') inDouble = !inDouble;
      else if (!inSingle && !inDouble) {
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (depth === 0 && /\s/.test(s[i - 1] || '') && /^AS\b/i.test(s.slice(i)) && /\s/.test(s[i + 2] || '')) {
          asIdx = i;
        }
      }
    }
    if (asIdx !== -1) {
      const expr = s.slice(0, asIdx).trim();
      const alias = unquoteIdent(s.slice(asIdx + 2).trim());
      return { isWildcard: false, raw: s, expr, label: alias };
    }

    // Trailing space alias: e.g. `sal salary` or `job "employee job"` or `sal*12 "annual salary"`
    // Must not split `CASE ... END`, or `TRIM('S' FROM ename)` (last token inside parens)
    const trailingMatch = s.match(/^([\s\S]+?)\s+("[^"]+"|[\w\u0600-\u06FF]+)$/);
    if (trailingMatch) {
      const head = trailingMatch[1].trim();
      const tail = unquoteIdent(trailingMatch[2]);
      // Ensure `head` is a balanced expression and doesn't end with an operator or keyword
      let d = 0, sQ = false, dQ = false;
      for (let i = 0; i < head.length; i++) {
        const c = head[i];
        if (!dQ && c === "'" && head[i - 1] !== '\\') sQ = !sQ;
        else if (!sQ && c === '"' && head[i - 1] !== '\\') dQ = !dQ;
        else if (!sQ && !dQ) {
          if (c === '(') d++;
          else if (c === ')') d = Math.max(0, d - 1);
        }
      }
      if (d === 0 && !sQ && !dQ && !/[+\-*/|=<>]$/.test(head) && !/\b(?:CASE|WHEN|THEN|ELSE|AND|OR|NOT|FROM)$/i.test(head) && !/^END$/i.test(tail)) {
        return { isWildcard: false, raw: s, expr: head, label: tail };
      }
    }

    return { isWildcard: false, raw: s, expr: s, label: s };
  }

  function exprHasAggregate(expr) {
    if (!expr) return false;
    let inSingle = false, inDouble = false;
    for (let i = 0; i < expr.length; i++) {
      const c = expr[i];
      if (!inDouble && c === "'" && expr[i - 1] !== '\\') inSingle = !inSingle;
      else if (!inSingle && c === '"' && expr[i - 1] !== '\\') inDouble = !inDouble;
      else if (!inSingle && !inDouble && /[A-Za-z_]/.test(c)) {
        const m = expr.slice(i).match(/^([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
        if (m && (i === 0 || !/[A-Za-z0-9_.]/.test(expr[i - 1]))) {
          if (AGGREGATE_FUNCTIONS.has(m[1].toUpperCase())) return true;
        }
      }
    }
    return false;
  }

  function exprHasSubquery(expr) {
    return /\(\s*SELECT\b/i.test(expr || '');
  }

  function evaluateSelectQuery(stmtText, execCtx) {
    const clauses = splitSelectClauses(stmtText);
    if (!clauses) return null;

    const fromParsed = parseFromClause(clauses.from, execCtx);
    if (fromParsed.missingTableName) {
      return { type: 'ERROR', missingTableName: fromParsed.missingTableName, message: `الجدول "${fromParsed.missingTableName}" غير موجود للاستعلام` };
    }
    if (fromParsed.error) {
      return { type: 'ERROR', message: fromParsed.error };
    }

    const sources = fromParsed.sources;
    const primarySource = sources[0];

    // Check ORA-00934: aggregate in WHERE
    if (clauses.where && exprHasAggregate(clauses.where) && !exprHasSubquery(clauses.where)) {
      return { type: 'ERROR', message: 'لا يُسمح بدوال التجميع (مثل AVG/SUM) داخل WHERE — استخدم HAVING بعد GROUP BY (ORA-00934)' };
    }

    // Build combined row contexts
    let joinedRows = [];
    const oracleOuter = fromParsed.mode === 'COMMA' ? extractOracleOuterJoin(clauses.where) : null;
    const effectiveWhere = oracleOuter ? oracleOuter.restWhere : clauses.where;

    if (fromParsed.mode === 'ANSI') {
      joinedRows = fromParsed.baseSrc.tableObj.rows.map((r, idx) => ({
        primaryIdx: idx,
        sources: [{ alias: fromParsed.baseSrc.alias, tableName: fromParsed.baseSrc.tableName, row: r }]
      }));

      for (const j of fromParsed.joins) {
        const nextRows = [];
        const isLeft = j.kind.startsWith('LEFT');
        const isRight = j.kind.startsWith('RIGHT');
        const rightRows = j.source.tableObj.rows;

        if (isRight) {
          for (const rr of rightRows) {
            let matchedAny = false;
            for (const lr of joinedRows) {
              const cand = {
                primaryIdx: lr.primaryIdx,
                sources: [...lr.sources, { alias: j.source.alias, tableName: j.source.tableName, row: rr }]
              };
              if (!j.onCond || evaluateWhere(j.onCond, cand, execCtx)) {
                nextRows.push(cand);
                matchedAny = true;
              }
            }
            if (!matchedAny) {
              const emptyLeft = joinedRows[0]
                ? joinedRows[0].sources.map((s) => ({ alias: s.alias, tableName: s.tableName, row: {} }))
                : sources.slice(0, -1).map((s) => ({ alias: s.alias, tableName: s.tableName, row: {} }));
              nextRows.push({
                primaryIdx: -1,
                sources: [...emptyLeft, { alias: j.source.alias, tableName: j.source.tableName, row: rr }]
              });
            }
          }
        } else {
          for (const lr of joinedRows) {
            let matchedAny = false;
            for (const rr of rightRows) {
              const cand = {
                primaryIdx: lr.primaryIdx,
                sources: [...lr.sources, { alias: j.source.alias, tableName: j.source.tableName, row: rr }]
              };
              if (!j.onCond || evaluateWhere(j.onCond, cand, execCtx)) {
                nextRows.push(cand);
                matchedAny = true;
              }
            }
            if (isLeft && !matchedAny) {
              nextRows.push({
                primaryIdx: lr.primaryIdx,
                sources: [...lr.sources, { alias: j.source.alias, tableName: j.source.tableName, row: {} }]
              });
            }
          }
        }
        joinedRows = nextRows;
      }
    } else if (oracleOuter && sources.length === 2) {
      // Oracle (+) outer join between 2 tables
      const preservedIdx = sources.findIndex((s) => s.alias.toLowerCase() !== oracleOuter.outerTargetAlias);
      const outerIdx = preservedIdx === 0 ? 1 : 0;
      const pSrc = sources[preservedIdx];
      const oSrc = sources[outerIdx];
      const condExpr = `${oracleOuter.leftExpr} = ${oracleOuter.rightExpr}`;

      pSrc.tableObj.rows.forEach((pr, pRowIdx) => {
        let matched = false;
        oSrc.tableObj.rows.forEach((or, oRowIdx) => {
          const pair = [];
          pair[preservedIdx] = { alias: pSrc.alias, tableName: pSrc.tableName, row: pr };
          pair[outerIdx] = { alias: oSrc.alias, tableName: oSrc.tableName, row: or };
          const cand = {
            primaryIdx: preservedIdx === 0 ? pRowIdx : oRowIdx,
            sources: pair
          };
          if (evaluateWhere(condExpr, cand, execCtx)) {
            joinedRows.push(cand);
            matched = true;
          }
        });
        if (!matched) {
          const pair = [];
          pair[preservedIdx] = { alias: pSrc.alias, tableName: pSrc.tableName, row: pr };
          pair[outerIdx] = { alias: oSrc.alias, tableName: oSrc.tableName, row: {} };
          joinedRows.push({
            primaryIdx: preservedIdx === 0 ? pRowIdx : -1,
            sources: pair
          });
        }
      });
    } else {
      // Comma Cartesian product
      joinedRows = primarySource.tableObj.rows.map((r, idx) => ({
        primaryIdx: idx,
        sources: [{ alias: primarySource.alias, tableName: primarySource.tableName, row: r }]
      }));
      for (let sIdx = 1; sIdx < sources.length; sIdx++) {
        const nextSrc = sources[sIdx];
        const expanded = [];
        for (const lr of joinedRows) {
          for (const rr of nextSrc.tableObj.rows) {
            expanded.push({
              primaryIdx: lr.primaryIdx,
              sources: [...lr.sources, { alias: nextSrc.alias, tableName: nextSrc.tableName, row: rr }]
            });
          }
        }
        joinedRows = expanded;
      }
    }

    // Apply WHERE filter
    const filteredRows = effectiveWhere
      ? joinedRows.filter((rc) => evaluateWhere(effectiveWhere, rc, execCtx))
      : joinedRows;

    const rawSelectItems = splitTopLevelCommas(clauses.select).map(parseSelectItem);
    const hasSelectAgg = rawSelectItems.some((it) => !it.isWildcard && exprHasAggregate(it.expr));
    const hasGroupBy = Boolean(clauses.groupBy.trim());
    const hasHaving = Boolean(clauses.having.trim());
    const hasOrderAgg = Boolean(clauses.orderBy.trim()) && exprHasAggregate(clauses.orderBy);
    const isGroupedQuery = hasGroupBy || hasHaving || hasSelectAgg || hasOrderAgg;

    // Check ORA-00937: aggregate mixed with non-aggregate column without GROUP BY
    if (isGroupedQuery && !hasGroupBy) {
      const hasNonAggCol = rawSelectItems.some((it) => !it.isWildcard && !exprHasAggregate(it.expr) && /[A-Za-z_\u0600-\u06FF]/.test(it.expr) && !/^'.*'$/.test(it.expr) && !isDynamicSqlExpr(it.expr));
      if (hasNonAggCol) {
        return { type: 'ERROR', message: 'يجب استخدام GROUP BY عند الجمع بين الأعمدة ودوال التجميع (ORA-00937)' };
      }
    }

    // Expand wildcard items (* or alias.*) to concrete projection items
    const projectedItems = [];
    for (const item of rawSelectItems) {
      if (item.isWildcard) {
        if (item.expr === '*') {
          sources.forEach((src) => {
            src.tableObj.columns.forEach((col) => {
              projectedItems.push({
                expr: sources.length > 1 ? `${src.alias}.${col.name}` : col.name,
                label: col.name,
                colRef: col.name
              });
            });
          });
        } else {
          const aliasPart = item.expr.slice(0, -2).toLowerCase();
          const targetSrc = sources.find((s) => s.alias.toLowerCase() === aliasPart || s.tableName.toLowerCase() === aliasPart);
          if (targetSrc) {
            targetSrc.tableObj.columns.forEach((col) => {
              projectedItems.push({
                expr: `${targetSrc.alias}.${col.name}`,
                label: col.name,
                colRef: col.name
              });
            });
          }
        }
      } else {
        projectedItems.push(item);
      }
    }

    // Deduplicate column labels cleanly if two joined tables have same column name (e.g. e.deptno, d.deptno)
    const labelCounts = new Map();
    const resultColumns = projectedItems.map((it) => {
      const base = it.label;
      const cnt = (labelCounts.get(base) || 0) + 1;
      labelCounts.set(base, cnt);
      return cnt === 1 ? base : `${base}_${cnt}`;
    });

    const aggregates = [];
    let outputEntries = [];

    if (isGroupedQuery) {
      const groupExprs = hasGroupBy ? splitTopLevelCommas(clauses.groupBy) : [];
      const groupsMap = new Map();

      if (groupExprs.length === 0) {
        groupsMap.set('__ALL__', { keyVals: [], rows: filteredRows });
      } else {
        for (const rc of filteredRows) {
          const keyVals = groupExprs.map((ge) => evaluateExpr(ge, rc, execCtx));
          const keyStr = JSON.stringify(keyVals);
          if (!groupsMap.has(keyStr)) {
            groupsMap.set(keyStr, { keyVals, rows: [] });
          }
          groupsMap.get(keyStr).rows.push(rc);
        }
      }

      for (const group of groupsMap.values()) {
        const repRow = group.rows[0] || { primaryIdx: -1, sources: [] };
        const groupCtx = {
          primaryIdx: repRow.primaryIdx,
          sources: repRow.sources,
          groupRows: group.rows,
          computed: {}
        };

        if (hasHaving && evaluateWhere(clauses.having, groupCtx, execCtx) !== true) {
          continue;
        }

        const outRow = {};
        projectedItems.forEach((it, idx) => {
          const val = evaluateExpr(it.expr, groupCtx, execCtx);
          outRow[resultColumns[idx]] = val;
          groupCtx.computed[resultColumns[idx]] = val;
        });

        outputEntries.push({ outRow, evalCtx: groupCtx, primaryIdx: repRow.primaryIdx });
      }

      // Summary aggregates for banner when single group without GROUP BY
      if (!hasGroupBy && outputEntries.length === 1) {
        projectedItems.forEach((it, idx) => {
          if (exprHasAggregate(it.expr)) {
            aggregates.push({ label: resultColumns[idx], value: outputEntries[0].outRow[resultColumns[idx]] });
          }
        });
      }
    } else {
      outputEntries = filteredRows.map((rc) => {
        const evalCtx = { primaryIdx: rc.primaryIdx, sources: rc.sources, computed: {} };
        const outRow = {};
        projectedItems.forEach((it, idx) => {
          const val = evaluateExpr(it.expr, evalCtx, execCtx);
          outRow[resultColumns[idx]] = val;
          evalCtx.computed[resultColumns[idx]] = val;
        });
        return { outRow, evalCtx, primaryIdx: rc.primaryIdx };
      });
    }

    // Apply ORDER BY
    if (clauses.orderBy.trim()) {
      const orderSpecs = splitTopLevelCommas(clauses.orderBy).map((part) => {
        const m = part.match(/^([\s\S]+?)(?:\s+(ASC|DESC))?$/i);
        return {
          expr: m ? m[1].trim() : part.trim(),
          desc: m && m[2] ? m[2].toUpperCase() === 'DESC' : false
        };
      });

      outputEntries.sort((a, b) => {
        for (const spec of orderSpecs) {
          let va, vb;
          if (/^\d+$/.test(spec.expr)) {
            const colIdx = Number(spec.expr) - 1;
            const colKey = resultColumns[colIdx];
            va = colKey ? a.outRow[colKey] : null;
            vb = colKey ? b.outRow[colKey] : null;
          } else {
            va = evaluateExpr(spec.expr, a.evalCtx, execCtx);
            vb = evaluateExpr(spec.expr, b.evalCtx, execCtx);
          }
          if (va == null && vb == null) continue;
          if (va == null) return spec.desc ? -1 : 1;
          if (vb == null) return spec.desc ? 1 : -1;

          const cmp = compareValues('<', va, vb) === true ? -1 : (compareValues('>', va, vb) === true ? 1 : 0);
          if (cmp !== 0) return spec.desc ? -cmp : cmp;
        }
        return 0;
      });
    }

    // Apply DISTINCT
    if (clauses.distinct) {
      const seen = new Set();
      outputEntries = outputEntries.filter((entry) => {
        const key = JSON.stringify(resultColumns.map((c) => entry.outRow[c]));
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    // Apply LIMIT
    if (clauses.limit && /^\d+$/.test(clauses.limit.trim())) {
      outputEntries = outputEntries.slice(0, parseInt(clauses.limit.trim(), 10));
    }

    // Highlight matched rows in primary source table
    const matchedRowIndices = new Set();
    if (!primarySource.isVirtual) {
      // If simple single-table MIN/MAX without GROUP BY, highlight the extremum rows
      const singleAggItems = rawSelectItems.filter((it) => !it.isWildcard && /^(MIN|MAX)\s*\(/i.test(it.expr));
      if (!isGroupedQuery || (singleAggItems.length === 1 && rawSelectItems.length === 1 && !hasGroupBy && outputEntries.length === 1)) {
        if (isGroupedQuery && singleAggItems.length === 1 && rawSelectItems.length === 1 && !hasGroupBy) {
          const m = singleAggItems[0].expr.match(/^(?:MIN|MAX)\s*\(\s*([^)]+)\s*\)$/i);
          const targetVal = aggregates[0] ? aggregates[0].value : null;
          if (m && targetVal !== null) {
            filteredRows.forEach((rc) => {
              const v = evaluateExpr(m[1], rc, execCtx);
              if (compareValues('=', v, targetVal) === true && rc.primaryIdx >= 0) {
                matchedRowIndices.add(rc.primaryIdx);
              }
            });
          }
        } else {
          outputEntries.forEach((e) => {
            if (e.primaryIdx >= 0) matchedRowIndices.add(e.primaryIdx);
          });
        }
      }
    }

    const selectColsRaw = clauses.select.trim();
    const isSimpleStar = selectColsRaw === '*' && sources.length === 1 && !primarySource.isVirtual;
    const selectedColumns = selectColsRaw === '*'
      ? ['*']
      : projectedItems.map((it) => it.colRef || it.expr.split('.').pop()).filter(Boolean);

    const hasCalculatedOrAlias = rawSelectItems.some(
      (it) => !it.isWildcard && (it.label !== it.expr || /[+\-*/|()]/.test(it.expr))
    );
    const needsResultTable = Boolean(
      primarySource.isVirtual ||
      sources.length > 1 ||
      isGroupedQuery ||
      hasOrderAgg ||
      Boolean(clauses.orderBy.trim()) ||
      clauses.distinct ||
      hasCalculatedOrAlias ||
      !isSimpleStar
    );

    return {
      type: 'SELECT',
      tableName: primarySource.tableName,
      dbName: primarySource.dbName || (execCtx ? execCtx.activeDbName : null),
      isVirtual: primarySource.isVirtual,
      selectedColumns,
      matchedRowIndices,
      aggregates,
      resultColumns,
      resultRows: outputEntries.map((e) => e.outRow),
      needsResultTable,
      queryText: stmtText
    };
  }

  function handleSelect(stmt, tables, errors, execCtx) {
    const stmtText = stmt.text;
    const clauses = splitSelectClauses(stmtText);
    if (!clauses) {
      if (stmt.complete) {
        errors.push({
          ...findSpanInStmt(stmt, /^SELECT\b/i),
          message: 'صيغة SELECT غير مكتملة — مثال: SELECT * FROM table;'
        });
      }
      return null;
    }

    if (clauses.select) {
      const selectColsOffset = stmt.startOffset + stmtText.indexOf(clauses.select);
      validateFunctionCalls(clauses.select, selectColsOffset, errors);
    }
    if (clauses.where) {
      const whereOffset = stmt.startOffset + stmtText.indexOf(clauses.where);
      validateFunctionCalls(clauses.where, whereOffset, errors);
    }

    const res = evaluateSelectQuery(stmtText, { ...execCtx, tables });
    if (res && res.type === 'ERROR') {
      if (res.missingTableName) {
        if (stmt.complete || /\s+FROM\s+[\w\u0600-\u06FF.]+\s+/i.test(stmtText)) {
          errors.push({
            ...findSpanInStmt(stmt, /\bFROM\s+([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)/i, 1),
            message: res.message
          });
        }
      } else {
        errors.push({
          ...findSpanInStmt(stmt, /^SELECT\b/i),
          message: res.message
        });
      }
    }
    return res;
  }

  function handleDescribe(stmt, tables, errors, execCtx) {
    const m = stmt.text.match(/^DESC(?:RIBE)?\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?(?:\.[`"\[]?[\w\u0600-\u06FF]+[`"\]]?)?)/i);
    if (!m) {
      if (stmt.complete) {
        errors.push({ ...findSpanInStmt(stmt, /^DESC(?:RIBE)?\b/i), message: 'حدد اسم الجدول — مثال: DESC emp;' });
      }
      return null;
    }
    const rawRef = m[1];
    const resolved = resolveTableRef(rawRef, { ...execCtx, tables });
    const tbl = resolved ? resolved.tableObj : null;
    const rawName = unquoteIdent(rawRef.includes('.') ? rawRef.split('.').pop() : rawRef);
    if (!tbl) {
      if (stmt.complete) {
        errors.push({ ...findSpanInStmt(stmt, /^DESC(?:RIBE)?\s+(\S+)/i, 1), message: `الجدول "${rawName}" غير موجود` });
      }
      return { type: 'ERROR', message: `الجدول "${rawName}" غير موجود` };
    }
    const resultRows = tbl.columns.map((col) => ({
      Name: col.name,
      'Null?': (col.constraints && (col.constraints.notNull || col.constraints.pk)) ? 'NOT NULL' : '',
      Type: col.type
    }));
    return {
      type: 'SELECT',
      isDescribe: true,
      tableName: tbl.name,
      dbName: resolved.dbName || null,
      selectedColumns: ['*'],
      matchedRowIndices: new Set(),
      aggregates: [],
      resultColumns: ['Name', 'Null?', 'Type'],
      resultRows,
      needsResultTable: true,
      queryText: stmt.text
    };
  }

  function collectRelations(tablesMap) {
    const relations = [];
    for (const table of tablesMap.values()) {
      for (const col of table.columns) {
        if (!col.constraints.fk) continue;
        const targetTbl = tablesMap.get(col.constraints.fk.table.toLowerCase());
        const targetCol = targetTbl
          ? targetTbl.columns.find((c) => c.name.toLowerCase() === col.constraints.fk.column.toLowerCase())
          : null;
        relations.push({
          fromTable: table.name,
          fromCol: col.name,
          toTable: targetTbl ? targetTbl.name : col.constraints.fk.table,
          toCol: targetCol ? targetCol.name : col.constraints.fk.column,
          valid: Boolean(targetTbl && targetCol)
        });
      }
    }
    return relations;
  }

  function cloneTablesMap(srcMap) {
    const copy = new Map();
    for (const [k, tbl] of srcMap.entries()) {
      copy.set(k, {
        name: tbl.name,
        columns: tbl.columns.map((c) => ({
          name: c.name,
          type: c.type,
          constraints: {
            ...c.constraints,
            fk: c.constraints.fk ? { ...c.constraints.fk } : null
          }
        })),
        rows: tbl.rows.map((r) => ({ ...r })),
        autoIncCounters: { ...tbl.autoIncCounters },
        constraintDefs: (tbl.constraintDefs || []).map((d) => ({
          ...d,
          columns: [...(d.columns || [])],
          refColumns: d.refColumns ? [...d.refColumns] : undefined
        })),
        status: tbl.status
      });
    }
    return copy;
  }

  function evaluateSQL(sqlText, options) {
    const opts = options || {};
    const preludeScripts = Array.isArray(opts.preludeScripts) ? opts.preludeScripts : [];
    const allowIncomplete = Boolean(opts.allowIncomplete);
    const errors = [];
    const preludeErrors = [];
    let databases = new Map();
    let implicitTables = new Map();
    let activeDbKey = null;
    let activeSelect = null;
    let lastAction = null;

    function takeSnapshot() {
      const dbSnap = new Map();
      for (const [k, db] of databases.entries()) {
        dbSnap.set(k, { name: db.name, tables: cloneTablesMap(db.tables), isExplicit: true });
      }
      return {
        databases: dbSnap,
        implicitTables: cloneTablesMap(implicitTables),
        activeDbKey
      };
    }

    let committedSnapshot = takeSnapshot();
    const savepoints = new Map();

    function restoreSnapshot(snap) {
      databases = new Map();
      for (const [k, db] of snap.databases.entries()) {
        databases.set(k, { name: db.name, tables: cloneTablesMap(db.tables), isExplicit: true });
      }
      implicitTables = cloneTablesMap(snap.implicitTables);
      activeDbKey = snap.activeDbKey;
    }

    function autoCommit() {
      committedSnapshot = takeSnapshot();
      savepoints.clear();
    }

    function getTargetTables(rawTableName) {
      if (rawTableName && rawTableName.includes('.')) {
        const parts = rawTableName.split('.');
        const dbName = unquoteIdent(parts[0]);
        const db = databases.get(dbName.toLowerCase());
        if (db) return { tables: db.tables, dbName: db.name };
      }
      if (activeDbKey && databases.has(activeDbKey)) {
        const db = databases.get(activeDbKey);
        return { tables: db.tables, dbName: db.name };
      }
      return { tables: implicitTables, dbName: null };
    }

    function executeStatements(stmts, stmtErrors, isPrelude, allowExecIncomplete) {
      const execSharedCtx = () => ({
        databases,
        activeDbName: activeDbKey && databases.has(activeDbKey) ? databases.get(activeDbKey).name : null
      });

      for (const stmt of stmts) {
        const text = stmt.text;
        if (!stmt.complete && !allowExecIncomplete) {
          if (/\s/.test(text)) {
            const firstWordMatch = text.match(/^([A-Za-z_]+)/);
            const badWord = firstWordMatch ? firstWordMatch[1] : text.split(/\s+/)[0];
            if (!/^(CREATE|USE|INSERT|SELECT|UPDATE|DELETE|ALTER|DROP|RENAME|TRUNCATE|DESC|DESCRIBE|COMMIT|ROLLBACK|SAVEPOINT)$/i.test(badWord)) {
              stmtErrors.push({
                ...findSpanInStmt(stmt, /^(\S+)/, 1),
                message: `أمر SQL غير معروف: "${badWord}"`
              });
            }
          }
          if (!isPrelude) {
            lastAction = { type: 'ERROR', message: 'الفاصلة المنقوطة (;) ضرورية في نهاية كل أمر SQL' };
          }
          continue;
        }
        if (/^CREATE\s+DATABASE\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const m = text.match(/^CREATE\s+DATABASE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
          if (m) {
            if (!stmt.complete && !stmt.hasTrailingSpace) continue;
            const dbName = unquoteIdent(m[1]);
            const dbKey = dbName.toLowerCase();
            if (!databases.has(dbKey)) {
              databases.set(dbKey, { name: dbName, tables: new Map(), isExplicit: true });
            }
            if (activeDbKey === null) activeDbKey = dbKey;
            autoCommit();
            if (!isPrelude) lastAction = { type: 'CREATE_DB', dbName };
          } else if (stmt.complete) {
            stmtErrors.push({
              ...findSpanInStmt(stmt, /^CREATE\s+DATABASE\b/i),
              message: 'يرجى تحديد اسم قاعدة البيانات — مثال: CREATE DATABASE school_db;'
            });
          }
        } else if (/^USE\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const m = text.match(/^USE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
          if (m) {
            const dbName = unquoteIdent(m[1]);
            const dbKey = dbName.toLowerCase();
            if (databases.has(dbKey)) {
              activeDbKey = dbKey;
              if (!isPrelude) lastAction = { type: 'USE_DB', dbName: databases.get(dbKey).name };
            } else if (stmt.complete || stmt.hasTrailingSpace) {
              stmtErrors.push({
                ...findSpanInStmt(stmt, /^USE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i, 1),
                message: `قاعدة البيانات "${dbName}" غير موجودة — أنشئها أولاً عبر CREATE DATABASE`
              });
              if (!isPrelude) lastAction = { type: 'ERROR', message: `قاعدة البيانات "${dbName}" غير موجودة` };
            }
          }
        } else if (/^DROP\s+DATABASE\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const m = text.match(/^DROP\s+DATABASE\s+(?:IF\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
          if (m) {
            const dbName = unquoteIdent(m[1]);
            const dbKey = dbName.toLowerCase();
            if (!/\bIF\s+EXISTS\b/i.test(text) && !databases.has(dbKey) && stmt.complete) {
              stmtErrors.push({
                ...findSpanInStmt(stmt, /^DROP\s+DATABASE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i, 1),
                message: `قاعدة البيانات "${dbName}" غير موجودة للحذف`
              });
            } else {
              databases.delete(dbKey);
              if (activeDbKey === dbKey) {
                activeDbKey = databases.size > 0 ? databases.keys().next().value : null;
              }
              autoCommit();
              if (!isPrelude) lastAction = { type: 'DROP_DB', dbName };
            }
          }
        } else if (/^CREATE\s+TABLE\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const hm = text.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)/i);
          const ctx = getTargetTables(hm ? hm[1] : '');
          const act = handleCreateTable(text, stmt.complete, ctx.tables, execSharedCtx());
          if (!isPrelude) lastAction = act;
          if (act && act.type === 'CREATE' && act.status === 'ready') {
            autoCommit();
          }
        } else if (/^ALTER\s+TABLE\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const hm = text.match(/^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)/i);
          const ctx = getTargetTables(hm ? hm[1] : '');
          const act = handleAlterTable(text, ctx.tables);
          if (act && act.type === 'ERROR') {
            stmtErrors.push({
              ...findSpanInStmt(stmt, /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)/i, 1),
              message: act.message
            });
          } else if (act) {
            autoCommit();
          }
          if (!isPrelude) lastAction = act;
        } else if (/^DROP\s+TABLE\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const m = text.match(/^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)/i);
          const ctx = getTargetTables(m ? m[1] : '');
          if (m) {
            const rawTbl = m[1].includes('.') ? m[1].split('.').pop() : m[1];
            const tblName = unquoteIdent(rawTbl);
            if (!/\bIF\s+EXISTS\b/i.test(text) && !ctx.tables.has(tblName.toLowerCase()) && stmt.complete) {
              stmtErrors.push({
                ...findSpanInStmt(stmt, /^DROP\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)/i, 1),
                message: `الجدول "${tblName}" غير موجود للحذف`
              });
            } else {
              ctx.tables.delete(tblName.toLowerCase());
              autoCommit();
              if (!isPrelude) lastAction = { type: 'DROP', tableName: tblName };
            }
          }
        } else if (/^RENAME\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const ctx = getTargetTables('');
          const m = text.match(/^RENAME\s+(?:TABLE\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+TO\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
          if (m) {
            const oldName = unquoteIdent(m[1]);
            const newName = unquoteIdent(m[2]);
            const tbl = ctx.tables.get(oldName.toLowerCase());
            if (!tbl && stmt.complete) {
              stmtErrors.push({ ...findSpanInStmt(stmt, /^RENAME\s+(?:TABLE\s+)?(\S+)/i, 1), message: `الجدول "${oldName}" غير موجود` });
            } else if (tbl) {
              ctx.tables.delete(oldName.toLowerCase());
              tbl.name = newName;
              ctx.tables.set(newName.toLowerCase(), tbl);
              for (const other of ctx.tables.values()) {
                other.columns.forEach((c) => {
                  if (c.constraints.fk && c.constraints.fk.table.toLowerCase() === oldName.toLowerCase()) {
                    c.constraints.fk.table = newName;
                  }
                });
              }
              autoCommit();
              if (!isPrelude) lastAction = { type: 'ALTER', tableName: newName };
            }
          }
        } else if (/^TRUNCATE\s+TABLE\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const m = text.match(/^TRUNCATE\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)/i);
          const ctx = getTargetTables(m ? m[1] : '');
          if (m) {
            const rawTbl = m[1].includes('.') ? m[1].split('.').pop() : m[1];
            const tblName = unquoteIdent(rawTbl);
            const tbl = ctx.tables.get(tblName.toLowerCase());
            if (tbl) {
              tbl.rows = [];
              tbl.autoIncCounters = {};
              autoCommit();
              if (!isPrelude) lastAction = { type: 'DELETE', tableName: tbl.name };
            } else if (stmt.complete) {
              stmtErrors.push({ ...findSpanInStmt(stmt, /^TRUNCATE\s+TABLE\s+(\S+)/i, 1), message: `الجدول "${tblName}" غير موجود` });
            }
          }
        } else if (/^COMMIT\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          autoCommit();
          if (!isPrelude) lastAction = { type: 'COMMIT' };
        } else if (/^SAVEPOINT\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const m = text.match(/^SAVEPOINT\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
          if (m) {
            const spName = unquoteIdent(m[1]);
            savepoints.set(spName.toLowerCase(), takeSnapshot());
            if (!isPrelude) lastAction = { type: 'SAVEPOINT', name: spName };
          }
        } else if (/^ROLLBACK\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const m = text.match(/^ROLLBACK\s+(?:TO\s+(?:SAVEPOINT\s+)?)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
          if (m && savepoints.has(unquoteIdent(m[1]).toLowerCase())) {
            restoreSnapshot(savepoints.get(unquoteIdent(m[1]).toLowerCase()));
          } else {
            restoreSnapshot(committedSnapshot);
          }
          if (!isPrelude) lastAction = { type: 'ROLLBACK' };
        } else if (/^INSERT\s+INTO\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const hm = text.match(/^INSERT\s+INTO\s+([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)/i);
          const ctx = getTargetTables(hm ? hm[1] : '');
          const cleanStmt = (hm && hm[1].includes('.'))
            ? { ...stmt, text: text.replace(hm[1], hm[1].split('.').pop()) }
            : stmt;
          const act = handleInsert(cleanStmt, ctx.tables, stmtErrors, execSharedCtx());
          if (!isPrelude) lastAction = act;
        } else if (/^UPDATE\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const hm = text.match(/^UPDATE\s+([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)/i);
          const ctx = getTargetTables(hm ? hm[1] : '');
          const cleanText = (hm && hm[1].includes('.')) ? text.replace(hm[1], hm[1].split('.').pop()) : text;
          const act = handleUpdate(cleanText, ctx.tables, execSharedCtx());
          if (!isPrelude) lastAction = act;
        } else if (/^DELETE\b/i.test(text)) {
          if (!isPrelude) activeSelect = null;
          const hm = text.match(/^DELETE\s+(?:FROM\s+)?([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)/i);
          const ctx = getTargetTables(hm ? hm[1] : '');
          const cleanStmt = (hm && hm[1].includes('.'))
            ? { ...stmt, text: text.replace(hm[1], hm[1].split('.').pop()) }
            : stmt;
          const act = handleDelete(cleanStmt, ctx.tables, stmtErrors, execSharedCtx());
          if (!isPrelude) lastAction = act;
        } else if (/^DESC(?:RIBE)?\b/i.test(text)) {
          if (isPrelude) continue;
          const ctx = getTargetTables('');
          const res = handleDescribe(stmt, ctx.tables, stmtErrors, execSharedCtx());
          if (res && res.type === 'SELECT') {
            if (!res.dbName) res.dbName = ctx.dbName;
            activeSelect = res;
            lastAction = res;
          } else if (res) {
            lastAction = res;
          }
        } else if (/^SELECT\b/i.test(text)) {
          if (isPrelude) continue;
          const ctx = getTargetTables('');
          const res = handleSelect(stmt, ctx.tables, stmtErrors, execSharedCtx());
          if (res && res.type === 'SELECT') {
            if (!res.dbName) res.dbName = ctx.dbName;
            activeSelect = res;
            lastAction = res;
          } else if (res) {
            lastAction = res;
          }
        } else if (stmt.complete || /\s/.test(text)) {
          const firstWordMatch = text.match(/^([A-Za-z_]+)/);
          const badWord = firstWordMatch ? firstWordMatch[1] : text.split(/\s+/)[0];
          if (!/^(CREATE|USE|INSERT|SELECT|UPDATE|DELETE|ALTER|DROP|RENAME|TRUNCATE|DESC|DESCRIBE|COMMIT|ROLLBACK|SAVEPOINT)$/i.test(badWord)) {
            stmtErrors.push({
              ...findSpanInStmt(stmt, /^(\S+)/, 1),
              message: `أمر SQL غير معروف: "${badWord}"`
            });
            if (!isPrelude) lastAction = { type: 'ERROR', message: `أمر SQL غير معروف: "${badWord}"` };
          }
        }
      }
    }

    // 1. Execute shared schema prelude tabs first (databases & tables across open schema files)
    for (const pre of preludeScripts) {
      if (!pre || !pre.code || !pre.code.trim()) continue;
      const preErrs = [];
      const preStmts = splitStatements(pre.code, preErrs, { allowIncomplete: false });
      executeStatements(preStmts, preErrs, true, false);
      if (preErrs.length > 0) {
        preludeErrors.push({
          id: pre.id,
          name: pre.name,
          errors: preErrs
        });
      }
    }

    // 2. Execute currently active editor tab
    const activeStmts = splitStatements(sqlText || '', errors, { allowIncomplete });
    executeStatements(activeStmts, errors, false, allowIncomplete);

    const dbList = [];
    if (implicitTables.size > 0) {
      dbList.push({
        name: 'default',
        isExplicit: false,
        isActive: activeDbKey === null,
        tables: Array.from(implicitTables.values()),
        relations: collectRelations(implicitTables)
      });
    }
    for (const [key, db] of databases.entries()) {
      dbList.push({
        name: db.name,
        isExplicit: true,
        isActive: key === activeDbKey,
        tables: Array.from(db.tables.values()),
        relations: collectRelations(db.tables)
      });
    }

    const activeDb = activeDbKey && databases.has(activeDbKey) ? databases.get(activeDbKey) : null;
    const activeTables = activeDb ? Array.from(activeDb.tables.values()) : Array.from(implicitTables.values());

    return {
      databases: dbList,
      activeDbName: activeDb ? activeDb.name : null,
      tables: activeTables,
      activeSelect,
      lastAction,
      errors,
      preludeErrors
    };
  }

  global.SQLEngine = {
    evaluateSQL
  };
})(window);
