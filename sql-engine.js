/**
 * Live SQL Parser & Visual State Engine
 * Evaluates full and partial SQL scripts in real time so tables, columns,
 * constraints, rows, and SELECT highlights update as the user types.
 */
(function (global) {
  'use strict';

  const DATA_TYPES = new Set([
    'INT', 'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT', 'MEDIUMINT',
    'INT2', 'INT4', 'INT8',
    'VARCHAR', 'VARCHAR2', 'CHAR', 'NCHAR', 'NVARCHAR', 'NVARCHAR2',
    'TEXT', 'TINYTEXT', 'MEDIUMTEXT', 'LONGTEXT', 'NTEXT', 'CLOB', 'NCLOB', 'STRING',
    'DECIMAL', 'DEC', 'NUMERIC', 'FIXED', 'FLOAT', 'FLOAT4', 'FLOAT8', 'DOUBLE', 'REAL',
    'MONEY', 'SMALLMONEY',
    'BOOLEAN', 'BOOL', 'BIT',
    'DATE', 'DATETIME', 'DATETIME2', 'SMALLDATETIME', 'DATETIMEOFFSET',
    'TIMESTAMP', 'TIMESTAMPTZ', 'TIME', 'TIMETZ', 'YEAR', 'INTERVAL',
    'SERIAL', 'BIGSERIAL', 'SMALLSERIAL',
    'JSON', 'JSONB', 'XML', 'BLOB', 'TINYBLOB', 'MEDIUMBLOB', 'LONGBLOB',
    'BINARY', 'VARBINARY', 'BYTEA',
    'ENUM', 'SET', 'UUID', 'UNIQUEIDENTIFIER', 'INET', 'CIDR', 'MACADDR',
    'GEOMETRY', 'POINT', 'POLYGON'
  ]);

  const VALID_SQL_FUNCTIONS = new Set([
    'COUNT', 'SUM', 'AVG', 'MIN', 'MAX',
    'CONCAT', 'UPPER', 'UCASE', 'LOWER', 'LCASE', 'LENGTH', 'CHAR_LENGTH', 'LEN',
    'SUBSTRING', 'SUBSTR', 'TRIM', 'LTRIM', 'RTRIM', 'REPLACE', 'LEFT', 'RIGHT',
    'REVERSE', 'INSTR', 'LPAD', 'RPAD',
    'ROUND', 'CEIL', 'CEILING', 'FLOOR', 'ABS', 'MOD', 'POWER', 'POW', 'SQRT',
    'RAND', 'TRUNCATE', 'SIGN',
    'NOW', 'CURRENT_DATE', 'CURRENT_TIME', 'CURRENT_TIMESTAMP', 'CURDATE', 'CURTIME',
    'LOCALTIME', 'LOCALTIMESTAMP', 'UTC_DATE', 'UTC_TIME', 'UTC_TIMESTAMP',
    'GETDATE', 'SYSDATE', 'UNIX_TIMESTAMP', 'FROM_UNIXTIME', 'STR_TO_DATE',
    'DATE', 'DATETIME', 'TIMESTAMP', 'TIME', 'YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE', 'SECOND',
    'DATEDIFF', 'TIMEDIFF', 'TIMESTAMPDIFF', 'TIMESTAMPADD', 'DATE_ADD', 'DATE_SUB', 'DATE_FORMAT', 'EXTRACT',
    'COALESCE', 'IFNULL', 'ISNULL', 'NVL', 'NULLIF', 'IF', 'IIF', 'CAST', 'CONVERT', 'UUID',
    'ROW_NUMBER', 'RANK', 'DENSE_RANK', 'LAG', 'LEAD', 'FIRST_VALUE', 'LAST_VALUE'
  ]);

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

  function splitStatements(sql, errors) {
    const clean = stripCommentsPreserveOffsets(sql);
    const statements = [];
    let start = 0;
    let depth = 0;
    let inSingle = false;
    let inDouble = false;

    function pushSlice(endIdx, complete) {
      const raw = clean.slice(start, endIdx);
      const leadingSpaces = raw.length - raw.trimStart().length;
      const trimmed = raw.trim();
      if (trimmed) {
        statements.push({
          text: trimmed,
          startOffset: start + leadingSpaces,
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

        // Detect missing semicolon: a new top-level SQL command starting on a new line at depth 0
        if (depth === 0 && ch === '\n') {
          const rest = clean.slice(i + 1);
          const nextCmdMatch = rest.match(/^[ \t]*(CREATE\s+(?:TABLE|DATABASE)|USE\b|INSERT\s+INTO|SELECT\b|UPDATE\b|DELETE\s+FROM|ALTER\s+TABLE|DROP\s+(?:TABLE|DATABASE))/i);
          if (nextCmdMatch) {
            const prevContent = clean.slice(start, i).trim();
            if (prevContent) {
              const cmdOffset = i + 1 + (nextCmdMatch[0].length - nextCmdMatch[1].length);
              if (errors) {
                errors.push({
                  start: cmdOffset,
                  end: cmdOffset + nextCmdMatch[1].length,
                  message: 'نقص فاصلة منقوطة (;) في نهاية الأمر السابق'
                });
              }
              pushSlice(i, false);
              start = i + 1;
            }
          }
        }
      }

      if (ch === ';' && !inSingle && !inDouble) {
        pushSlice(i, true);
        start = i + 1;
        depth = 0;
      }
    }

    if (start < clean.length) {
      pushSlice(clean.length, false);
    }
    return statements;
  }

  function validateFunctionCalls(expr, exprStartOffset, errors) {
    if (!expr) return;
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < expr.length; i++) {
      const ch = expr[i];
      if (!inDouble && ch === "'" && expr[i - 1] !== '\\') inSingle = !inSingle;
      else if (!inSingle && ch === '"' && expr[i - 1] !== '\\') inDouble = !inDouble;
      else if (!inSingle && !inDouble && /[A-Za-z_]/.test(ch)) {
        const m = expr.slice(i).match(/^([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
        if (m && (i === 0 || !/[A-Za-z0-9_]/.test(expr[i - 1]))) {
          const fnName = m[1].toUpperCase();
          if (
            !VALID_SQL_FUNCTIONS.has(fnName) &&
            !['IN', 'NOT', 'AND', 'OR', 'VALUES', 'EXISTS', 'OVER'].includes(fnName)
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

  function formatLocalTimestamp(d) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function formatLocalDate(d) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function formatLocalTime(d) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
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
      case 'SYSDATE':
        return formatLocalTimestamp(now);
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
      let depth = 0;
      let inSingle = false;
      let inDouble = false;
      let j = i;
      while (j < rest.length) {
        const c = rest[j];
        if (!inDouble && c === "'" && rest[j - 1] !== '\\') inSingle = !inSingle;
        else if (!inSingle && c === '"' && rest[j - 1] !== '\\') inDouble = !inDouble;
        else if (!inSingle && !inDouble) {
          if (c === '(') depth++;
          else if (c === ')') {
            depth--;
            if (depth === 0) {
              j++;
              break;
            }
          }
        }
        j++;
      }
      return rest.slice(i, j);
    }

    // Bare token or function call like CURRENT_TIMESTAMP, CURRENT_TIMESTAMP(6), NOW(), -1, TRUE
    const fnOrWord = rest.slice(i).match(/^(?:[A-Za-z_][A-Za-z0-9_]*\s*\([^)]*\)|\S+)/);
    return fnOrWord ? fnOrWord[0] : null;
  }

  function parseColumnDefinition(defStr) {
    const trimmed = defStr.trim();
    if (!trimmed) return null;

    // Skip table-level constraints like PRIMARY KEY (id), UNIQUE (email), CONSTRAINT ...
    if (/^(PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CONSTRAINT|CHECK|INDEX|KEY)\b/i.test(trimmed)) {
      return { tableConstraint: trimmed };
    }

    // Match column name
    const nameMatch = trimmed.match(/^([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s*(.*)$/s);
    if (!nameMatch) return null;

    const name = unquoteIdent(nameMatch[1]);
    let rest = (nameMatch[2] || '').trim();

    // Extract data type (supports multi-word types like DOUBLE PRECISION, TIMESTAMP WITH TIME ZONE, CHARACTER VARYING(50), VARCHAR2(50), DATETIME2)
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

    // Consume optional numeric type modifiers (UNSIGNED, SIGNED, ZEROFILL)
    const modMatch = rest.match(/^((?:UNSIGNED|SIGNED|ZEROFILL)(?:\s+(?:UNSIGNED|SIGNED|ZEROFILL))*)\s*(.*)$/is);
    if (modMatch && type !== '...') {
      rest = (modMatch[2] || '').trim();
    }

    const upperRest = rest.toUpperCase();
    const constraints = {
      pk: /\bPRIMARY\s+KEY\b/i.test(upperRest),
      notNull: /\bNOT\s+NULL\b/i.test(upperRest),
      unique: /\bUNIQUE\b/i.test(upperRest),
      autoIncrement: /\bAUTO_INCREMENT\b|\bAUTOINCREMENT\b|\bIDENTITY\b/i.test(upperRest) ||
        type === 'SERIAL' || type === 'BIGSERIAL' || type === 'SMALLSERIAL',
      defaultValue: undefined,
      defaultIsDynamic: false,
      onUpdateDynamic: null,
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

  function handleCreateTable(stmtText, isComplete, tables) {
    const headerMatch = stmtText.match(
      /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?(?:\.[`"\[]?[\w\u0600-\u06FF]+[`"\]]?)?)\s*(?:\(([\s\S]*))?$/i
    );
    if (!headerMatch) return null;
    if (!isComplete && headerMatch[2] === undefined) return null;

    const rawName = headerMatch[1];
    const tableName = unquoteIdent(rawName.includes('.') ? rawName.split('.').pop() : rawName);
    let body = headerMatch[2] || '';

    // Remove trailing closing paren if present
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
    const tablePKs = new Set();
    const tableFKs = [];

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
          const pkMatch = parsed.tableConstraint.match(/^(?:CONSTRAINT\s+\S+\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i);
          if (pkMatch) {
            pkMatch[1].split(',').forEach((c) => tablePKs.add(unquoteIdent(c)));
          }
          const fkMatch = parsed.tableConstraint.match(
            /^(?:CONSTRAINT\s+[`"\[]?[\w\u0600-\u06FF]+[`"\]]?\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)\s*\(([^)]+)\)/i
          );
          if (fkMatch) {
            const localCols = fkMatch[1].split(',').map(unquoteIdent);
            const refTblRaw = fkMatch[2].includes('.') ? fkMatch[2].split('.').pop() : fkMatch[2];
            const refTbl = unquoteIdent(refTblRaw);
            const refCols = fkMatch[3].split(',').map(unquoteIdent);
            localCols.forEach((lc, idx) => {
              tableFKs.push({
                localCol: lc,
                targetTable: refTbl,
                targetCol: refCols[idx] || refCols[0]
              });
            });
          }
        } else {
          columns.push(parsed);
        }
      }
      for (const col of columns) {
        if (tablePKs.has(col.name)) {
          col.constraints.pk = true;
        }
        const fkDef = tableFKs.find((f) => f.localCol.toLowerCase() === col.name.toLowerCase());
        if (fkDef) {
          col.constraints.fk = { table: fkDef.targetTable, column: fkDef.targetCol };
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
      status
    };

    tables.set(tableName.toLowerCase(), tableObj);
    return { type: 'CREATE', tableName, status, colCount: columns.length };
  }

  function handleAlterTable(stmtText, tables) {
    const fkAddMatch = stmtText.match(
      /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+ADD\s+(?:CONSTRAINT\s+[`"\[]?[\w\u0600-\u06FF]+[`"\]]?\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)\s*\(([^)]+)\)/i
    );
    if (fkAddMatch) {
      const table = tables.get(unquoteIdent(fkAddMatch[1]).toLowerCase());
      if (!table) return { type: 'ERROR', message: `الجدول ${unquoteIdent(fkAddMatch[1])} غير موجود` };
      const localCol = unquoteIdent(fkAddMatch[2]);
      const refTblRaw = fkAddMatch[3].includes('.') ? fkAddMatch[3].split('.').pop() : fkAddMatch[3];
      const refTbl = unquoteIdent(refTblRaw);
      const refCol = unquoteIdent(fkAddMatch[4]);
      const col = table.columns.find((c) => c.name.toLowerCase() === localCol.toLowerCase());
      if (col) {
        col.constraints.fk = { table: refTbl, column: refCol };
      }
      return { type: 'ALTER', tableName: table.name };
    }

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

    const modifyMatch = stmtText.match(
      /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+(?:MODIFY|ALTER)\s+(?:COLUMN\s+)?([\s\S]+)$/i
    );
    if (modifyMatch) {
      const table = tables.get(unquoteIdent(modifyMatch[1]).toLowerCase());
      if (!table) return { type: 'ERROR', message: `الجدول ${unquoteIdent(modifyMatch[1])} غير موجود` };
      const newCol = parseColumnDefinition(modifyMatch[2]);
      if (newCol && !newCol.tableConstraint) {
        const idx = table.columns.findIndex((c) => c.name.toLowerCase() === newCol.name.toLowerCase());
        if (idx !== -1) {
          table.columns[idx] = newCol;
        }
        return { type: 'ALTER', tableName: table.name };
      }
    }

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

    const addMatch = stmtText.match(
      /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+ADD\s+(?:COLUMN\s+)?([\s\S]+)$/i
    );
    if (addMatch) {
      const table = tables.get(unquoteIdent(addMatch[1]).toLowerCase());
      if (!table) return { type: 'ERROR', message: `الجدول ${unquoteIdent(addMatch[1])} غير موجود` };
      const col = parseColumnDefinition(addMatch[2]);
      if (col && !col.tableConstraint) {
        const exists = table.columns.some((c) => c.name.toLowerCase() === col.name.toLowerCase());
        if (!exists) {
          table.columns.push(col);
          table.rows.forEach((r) => {
            r[col.name] = col.constraints.defaultValue !== undefined ? resolveColumnDefault(col) : null;
          });
        }
        return { type: 'ALTER', tableName: table.name };
      }
    }

    const dropMatch = stmtText.match(
      /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+DROP\s+(?:COLUMN\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i
    );
    if (dropMatch) {
      const table = tables.get(unquoteIdent(dropMatch[1]).toLowerCase());
      if (!table) return null;
      const colName = unquoteIdent(dropMatch[2]).toLowerCase();
      table.columns = table.columns.filter((c) => c.name.toLowerCase() !== colName);
      return { type: 'ALTER', tableName: table.name };
    }
    return null;
  }

  function extractTuplesWithOffsets(valuesStr, baseOffset) {
    const tuples = [];
    let i = 0;
    while (i < valuesStr.length) {
      if (valuesStr[i] === '(') {
        const tupleStart = i;
        let depth = 1;
        let inSingle = false;
        let inDouble = false;
        let start = i + 1;
        i++;
        while (i < valuesStr.length && depth > 0) {
          const ch = valuesStr[i];
          if (!inDouble && ch === "'" && valuesStr[i - 1] !== '\\') inSingle = !inSingle;
          else if (!inSingle && ch === '"' && valuesStr[i - 1] !== '\\') inDouble = !inDouble;
          else if (!inSingle && !inDouble) {
            if (ch === '(') depth++;
            else if (ch === ')') depth--;
          }
          i++;
        }
        if (depth === 0) {
          const tupleBody = valuesStr.slice(start, i - 1);
          const rawValues = splitTopLevelCommas(tupleBody);
          tuples.push({
            values: rawValues.map(parseValueOrDynamic),
            rawValues,
            start: baseOffset + tupleStart,
            end: baseOffset + i
          });
        }
      } else {
        i++;
      }
    }
    return tuples;
  }

  function handleInsert(stmt, tables, errors) {
    const stmtText = stmt.text;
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

    // Check unknown specified columns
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

      // Handle AUTO_INCREMENT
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

      // Check NOT NULL, PK/UNIQUE, and FOREIGN KEY constraints
      let constraintErr = null;
      for (const col of table.columns) {
        const v = row[col.name];
        if ((col.constraints.notNull || col.constraints.pk) && (v === null || v === undefined || v === '')) {
          constraintErr = `العمود "${col.name}" لا يقبل قيمة فارغة (NOT NULL)`;
          break;
        }
        if ((col.constraints.pk || col.constraints.unique) && v !== null && v !== undefined) {
          const dup = table.rows.some((r) => String(r[col.name]).toLowerCase() === String(v).toLowerCase());
          if (dup) {
            constraintErr = `قيمة مكررة (${v}) في العمود الفريد "${col.name}"`;
            break;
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
                constraintErr = `قيمة المفتاح الأجنبي (${v}) غير موجودة في ${parentTbl.name}.${targetCol.name}`;
                break;
              }
            }
          }
        }
      }

      if (constraintErr) {
        errors.push({ start: tuple.start, end: tuple.end, message: constraintErr });
        continue;
      }

      table.rows.push(row);
      insertedCount++;
    }

    return { type: 'INSERT', tableName: table.name, insertedCount };
  }

  // Tokenize WHERE expression
  function tokenizeWhere(expr) {
    const tokens = [];
    let i = 0;
    while (i < expr.length) {
      if (/\s/.test(expr[i])) {
        i++;
        continue;
      }
      if (expr[i] === '(' || expr[i] === ')' || expr[i] === ',') {
        tokens.push({ type: 'PUNCT', val: expr[i] });
        i++;
        continue;
      }
      const twoChar = expr.slice(i, i + 2);
      if (['!=', '<>', '>=', '<='].includes(twoChar)) {
        tokens.push({ type: 'OP', val: twoChar });
        i += 2;
        continue;
      }
      if (['=', '>', '<'].includes(expr[i])) {
        tokens.push({ type: 'OP', val: expr[i] });
        i++;
        continue;
      }
      if (expr[i] === "'" || expr[i] === '"') {
        const quote = expr[i];
        let str = '';
        i++;
        while (i < expr.length && expr[i] !== quote) {
          if (expr[i] === '\\' && i + 1 < expr.length) {
            str += expr[i + 1];
            i += 2;
          } else {
            str += expr[i];
            i++;
          }
        }
        i++;
        tokens.push({ type: 'STR', val: str });
        continue;
      }
      if (/-?\d+(\.\d+)?/.test(expr.slice(i)) && (expr[i] === '-' ? /\d/.test(expr[i + 1]) : true)) {
        const numMatch = expr.slice(i).match(/^-?\d+(\.\d+)?/);
        if (numMatch) {
          tokens.push({ type: 'NUM', val: Number(numMatch[0]) });
          i += numMatch[0].length;
          continue;
        }
      }
      const wordMatch = expr.slice(i).match(/^[`"\[]?[\w\u0600-\u06FF.]+[`"\]]?/);
      if (wordMatch) {
        tokens.push({ type: 'WORD', val: unquoteIdent(wordMatch[0]) });
        i += wordMatch[0].length;
        continue;
      }
      i++;
    }
    return tokens;
  }

  function evaluateWhere(whereExpr, row) {
    if (!whereExpr || !whereExpr.trim()) return true;
    const tokens = tokenizeWhere(whereExpr);
    if (tokens.length === 0) return true;

    let pos = 0;

    function peek() {
      return tokens[pos];
    }
    function consume() {
      return tokens[pos++];
    }

    function getRowVal(ident) {
      const key = Object.keys(row).find((k) => k.toLowerCase() === ident.toLowerCase());
      return key !== undefined ? row[key] : undefined;
    }

    function parseValue(tok) {
      if (!tok) return null;
      if (tok.type === 'STR' || tok.type === 'NUM') return tok.val;
      if (tok.type === 'WORD') {
        // Check if it's a function call: WORD '(' args ')'
        if (peek() && peek().type === 'PUNCT' && peek().val === '(') {
          consume(); // '('
          const args = [];
          while (peek() && !(peek().type === 'PUNCT' && peek().val === ')')) {
            const argTok = consume();
            if (argTok.type === 'PUNCT' && argTok.val === ',') continue;
            args.push(parseValue(argTok));
          }
          if (peek() && peek().type === 'PUNCT' && peek().val === ')') consume();
          return evalScalarFunction(tok.val, args);
        }
        if (/^NULL$/i.test(tok.val)) return null;
        if (/^TRUE$/i.test(tok.val)) return true;
        if (/^FALSE$/i.test(tok.val)) return false;
        if (isDynamicSqlExpr(tok.val)) return evaluateDynamicExpr(tok.val);
        const rv = getRowVal(tok.val);
        return rv !== undefined ? rv : tok.val;
      }
      return null;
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
        case 'LENGTH':
        case 'CHAR_LENGTH':
        case 'LEN': return a0 == null ? 0 : String(a0).length;
        case 'TRIM': return a0 == null ? null : String(a0).trim();
        case 'LTRIM': return a0 == null ? null : String(a0).trimStart();
        case 'RTRIM': return a0 == null ? null : String(a0).trimEnd();
        case 'CONCAT': return args.map((v) => (v == null ? '' : String(v))).join('');
        case 'SUBSTRING':
        case 'SUBSTR': {
          if (a0 == null) return null;
          const start = Math.max(0, (Number(a1) || 1) - 1);
          return a2 !== undefined ? String(a0).slice(start, start + Number(a2)) : String(a0).slice(start);
        }
        case 'REPLACE': return a0 == null ? null : String(a0).split(String(a1 ?? '')).join(String(a2 ?? ''));
        case 'LEFT': return a0 == null ? null : String(a0).slice(0, Number(a1) || 0);
        case 'RIGHT': return a0 == null ? null : String(a0).slice(-(Number(a1) || 0));
        case 'ABS': return a0 == null ? null : Math.abs(Number(a0));
        case 'ROUND': return a0 == null ? null : Number(Number(a0).toFixed(Number(a1) || 0));
        case 'CEIL':
        case 'CEILING': return a0 == null ? null : Math.ceil(Number(a0));
        case 'FLOOR': return a0 == null ? null : Math.floor(Number(a0));
        case 'SQRT': return a0 == null ? null : Math.sqrt(Number(a0));
        case 'POWER':
        case 'POW': return Math.pow(Number(a0), Number(a1));
        case 'MOD': return Number(a0) % Number(a1);
        case 'COALESCE':
        case 'IFNULL':
        case 'ISNULL':
        case 'NVL': return args.find((v) => v !== null && v !== undefined) ?? null;
        case 'NULLIF': return a0 === a1 ? null : a0;
        case 'IF':
        case 'IIF': return a0 ? a1 : a2;
        case 'NOW':
        case 'CURRENT_TIMESTAMP':
        case 'LOCALTIMESTAMP':
        case 'GETDATE':
        case 'SYSDATE': return formatLocalTimestamp(new Date());
        case 'UTC_TIMESTAMP': return new Date().toISOString().slice(0, 19).replace('T', ' ');
        case 'CURRENT_DATE':
        case 'CURDATE': return formatLocalDate(new Date());
        case 'UTC_DATE': return new Date().toISOString().slice(0, 10);
        case 'CURRENT_TIME':
        case 'CURTIME':
        case 'LOCALTIME': return formatLocalTime(new Date());
        case 'UTC_TIME': return new Date().toISOString().slice(11, 19);
        case 'DATE': return a0 ? String(a0).slice(0, 10) : formatLocalDate(new Date());
        case 'TIME': return a0 ? (String(a0).slice(11, 19) || String(a0).slice(0, 8)) : formatLocalTime(new Date());
        case 'DATETIME':
        case 'TIMESTAMP': return a0 ? String(a0) : formatLocalTimestamp(new Date());
        case 'UUID': return generatePseudoUuid();
        case 'YEAR': return a0 ? new Date(a0).getFullYear() : new Date().getFullYear();
        case 'MONTH': return a0 ? new Date(a0).getMonth() + 1 : new Date().getMonth() + 1;
        case 'DAY': return a0 ? new Date(a0).getDate() : new Date().getDate();
        default: return a0 ?? null;
      }
    }

    function parseOr() {
      let left = parseAnd();
      while (peek() && peek().type === 'WORD' && /^OR$/i.test(peek().val)) {
        consume();
        const right = parseAnd();
        left = left || right;
      }
      return left;
    }

    function parseAnd() {
      let left = parseNot();
      while (peek() && peek().type === 'WORD' && /^AND$/i.test(peek().val)) {
        consume();
        const right = parseNot();
        left = left && right;
      }
      return left;
    }

    function parseNot() {
      if (peek() && peek().type === 'WORD' && /^NOT$/i.test(peek().val)) {
        consume();
        return !parsePrimary();
      }
      return parsePrimary();
    }

    function parsePrimary() {
      const tok = peek();
      if (!tok) return true;

      if (tok.type === 'PUNCT' && tok.val === '(') {
        consume();
        const res = parseOr();
        if (peek() && peek().type === 'PUNCT' && peek().val === ')') consume();
        return res;
      }

      const leftTok = consume();
      const leftVal = parseValue(leftTok);
      const next = peek();

      if (!next) return Boolean(leftVal);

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

      // [NOT] IN (...)
      if (next.type === 'WORD' && /^(NOT|IN)$/i.test(next.val)) {
        let negate = false;
        if (/^NOT$/i.test(next.val)) {
          consume();
          negate = true;
        }
        if (peek() && peek().type === 'WORD' && /^IN$/i.test(peek().val)) {
          consume();
          if (peek() && peek().val === '(') consume();
          const list = [];
          while (peek() && peek().val !== ')') {
            const item = consume();
            if (item.val !== ',') list.push(parseValue(item));
          }
          if (peek() && peek().val === ')') consume();
          const matched = list.some((v) => String(v).toLowerCase() === String(leftVal).toLowerCase());
          return negate ? !matched : matched;
        }
      }

      // LIKE
      if (next.type === 'WORD' && /^LIKE$/i.test(next.val)) {
        consume();
        const patTok = consume();
        const pat = String(parseValue(patTok) ?? '');
        const regexStr = '^' + pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$';
        return new RegExp(regexStr, 'i').test(String(leftVal ?? ''));
      }

      // BETWEEN a AND b
      if (next.type === 'WORD' && /^BETWEEN$/i.test(next.val)) {
        consume();
        const low = parseValue(consume());
        if (peek() && /^AND$/i.test(peek().val)) consume();
        const high = parseValue(consume());
        return leftVal >= low && leftVal <= high;
      }

      // Binary operators
      if (next.type === 'OP') {
        const op = consume().val;
        const rightTok = consume();
        if (!rightTok) return true; // user still typing right-hand side
        const rightVal = parseValue(rightTok);

        if (leftVal === null || leftVal === undefined || rightVal === null || rightVal === undefined) {
          return op === '!=' || op === '<>' ? leftVal !== rightVal : false;
        }

        const numL = typeof leftVal === 'number' ? leftVal : Number(leftVal);
        const numR = typeof rightVal === 'number' ? rightVal : Number(rightVal);
        const bothNum = !Number.isNaN(numL) && !Number.isNaN(numR) && leftVal !== '' && rightVal !== '';

        const a = bothNum ? numL : String(leftVal).toLowerCase();
        const b = bothNum ? numR : String(rightVal).toLowerCase();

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

      return true;
    }

    try {
      return Boolean(parseOr());
    } catch {
      return true;
    }
  }

  function handleUpdate(stmtText, tables) {
    const match = stmtText.match(
      /^UPDATE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)\s+SET\s+([\s\S]+?)(?:\s+WHERE\s+([\s\S]+))?$/i
    );
    if (!match) return null;
    const table = tables.get(unquoteIdent(match[1]).toLowerCase());
    if (!table) return null;

    const assignments = splitTopLevelCommas(match[2]).map((part) => {
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) return null;
      const rawVal = part.slice(eqIdx + 1).trim();
      return {
        col: unquoteIdent(part.slice(0, eqIdx)),
        rawVal,
        val: parseValueOrDynamic(rawVal)
      };
    }).filter(Boolean);

    const whereClause = match[3] || '';
    let updated = 0;
    table.rows.forEach((row) => {
      if (evaluateWhere(whereClause, row)) {
        const assignedCols = new Set();
        assignments.forEach((a) => {
          const targetCol = table.columns.find((c) => c.name.toLowerCase() === a.col.toLowerCase());
          if (targetCol) {
            assignedCols.add(targetCol.name.toLowerCase());
            if (/^DEFAULT$/i.test(a.rawVal)) {
              row[targetCol.name] = resolveColumnDefault(targetCol);
            } else {
              row[targetCol.name] = a.val;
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

  function handleDelete(stmtText, tables) {
    const match = stmtText.match(
      /^DELETE\s+FROM\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)(?:\s+WHERE\s+([\s\S]+))?$/i
    );
    if (!match) return null;
    const table = tables.get(unquoteIdent(match[1]).toLowerCase());
    if (!table) return null;

    const whereClause = match[2] || '';
    if (!whereClause.trim()) {
      table.rows = [];
    } else {
      table.rows = table.rows.filter((row) => !evaluateWhere(whereClause, row));
    }
    return { type: 'DELETE', tableName: table.name };
  }

  function handleSelect(stmt, tables, errors) {
    const stmtText = stmt.text;
    const match = stmtText.match(
      /^SELECT\s+([\s\S]+?)\s+FROM\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)(?:\s+WHERE\s+([\s\S]+?))?(?:\s+ORDER\s+BY\s+([\s\S]+?))?(?:\s+LIMIT\s+(\d+))?$/i
    );
    if (!match) {
      if (stmt.complete) {
        errors.push({
          ...findSpanInStmt(stmt, /^SELECT\b/i),
          message: 'صيغة SELECT غير مكتملة — مثال: SELECT * FROM table;'
        });
      }
      return null;
    }

    const selectColsRaw = match[1].trim();
    const selectColsOffset = stmt.startOffset + stmtText.indexOf(selectColsRaw);
    validateFunctionCalls(selectColsRaw, selectColsOffset, errors);

    const tableName = unquoteIdent(match[2]);
    const table = tables.get(tableName.toLowerCase());
    if (!table) {
      // Only flag if user finished typing table name (followed by space, WHERE, ORDER, LIMIT, or ;)
      if (stmt.complete || /\s+FROM\s+[\w\u0600-\u06FF]+\s+/i.test(stmtText)) {
        errors.push({
          ...findSpanInStmt(stmt, /\bFROM\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i, 1),
          message: `الجدول "${tableName}" غير موجود للاستعلام`
        });
      }
      return { type: 'ERROR', message: `الجدول "${tableName}" غير موجود للاستعلام` };
    }

    const selectedColumns = selectColsRaw === '*'
      ? ['*']
      : splitTopLevelCommas(selectColsRaw).map((c) => unquoteIdent(c.split(/\s+AS\s+/i)[0]));

    const whereClause = match[3] || '';
    const limit = match[5] ? parseInt(match[5], 10) : Infinity;

    // Validate WHERE column references when operator follows
    if (whereClause.trim()) {
      const whereOffset = stmt.startOffset + stmtText.indexOf(whereClause);
      validateFunctionCalls(whereClause, whereOffset, errors);
      const whereColMatches = whereClause.matchAll(/\b([A-Za-z_][\w\u0600-\u06FF]*)\s*(?:=|!=|<>|>=|<=|>|<|\bIS\b|\bLIKE\b|\bIN\b|\bBETWEEN\b)/gi);
      for (const wm of whereColMatches) {
        const colIdent = wm[1];
        if (/^(AND|OR|NOT|NULL|TRUE|FALSE)$/i.test(colIdent)) continue;
        if (!table.columns.some((c) => c.name.toLowerCase() === colIdent.toLowerCase())) {
          const esc = colIdent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          errors.push({
            ...findSpanInStmt(stmt, new RegExp(`\\bWHERE\\b[\\s\\S]*?\\b(${esc})\\b`, 'i'), 1),
            message: `العمود "${colIdent}" غير موجود في جدول "${table.name}"`
          });
        }
      }
    }

    const matchedRowIndices = new Set();
    const matchedRows = [];
    let count = 0;
    table.rows.forEach((row, idx) => {
      if (count < limit && evaluateWhere(whereClause, row)) {
        matchedRowIndices.add(idx);
        matchedRows.push(row);
        count++;
      }
    });

    // Compute aggregate functions if present in SELECT list (e.g. COUNT(*), SUM(grade), AVG(grade), MAX(grade), MIN(grade))
    const aggregates = [];
    const extRowIndices = new Set();
    let hasExtremaOnly = false;
    let hasOtherAgg = false;
    const rawItems = selectColsRaw === '*' ? [] : splitTopLevelCommas(selectColsRaw);
    const resolvedSelectedCols = [];

    for (const item of rawItems) {
      const aggMatch = item.match(/^(COUNT|SUM|AVG|MIN|MAX)\s*\(\s*(\*|[\w\u0600-\u06FF]+)\s*\)(?:\s+AS\s+([\w\u0600-\u06FF]+))?/i);
      if (!aggMatch) {
        resolvedSelectedCols.push(unquoteIdent(item.split(/\s+AS\s+/i)[0]));
        continue;
      }
      const fn = aggMatch[1].toUpperCase();
      const arg = aggMatch[2];
      const label = aggMatch[3] || `${fn}(${arg})`;
      let val = 0;

      if (arg !== '*') resolvedSelectedCols.push(arg);

      if (fn === 'COUNT') {
        hasOtherAgg = true;
        if (arg === '*') {
          val = matchedRows.length;
        } else {
          const col = table.columns.find((c) => c.name.toLowerCase() === arg.toLowerCase());
          val = col ? matchedRows.filter((r) => r[col.name] !== null && r[col.name] !== undefined).length : 0;
        }
      } else {
        const col = table.columns.find((c) => c.name.toLowerCase() === arg.toLowerCase());
        const nums = col
          ? matchedRows.map((r) => Number(r[col.name])).filter((n) => !Number.isNaN(n))
          : [];
        if (nums.length === 0) {
          val = null;
        } else if (fn === 'SUM') {
          hasOtherAgg = true;
          val = nums.reduce((a, b) => a + b, 0);
        } else if (fn === 'AVG') {
          hasOtherAgg = true;
          val = Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));
        } else if (fn === 'MIN' || fn === 'MAX') {
          hasExtremaOnly = true;
          val = fn === 'MIN' ? Math.min(...nums) : Math.max(...nums);
          if (col) {
            matchedRowIndices.forEach((rIdx) => {
              if (Number(table.rows[rIdx][col.name]) === val) {
                extRowIndices.add(rIdx);
              }
            });
          }
        }
      }
      aggregates.push({ label, value: val });
    }

    const finalMatchedRowIndices = (hasExtremaOnly && !hasOtherAgg)
      ? extRowIndices
      : matchedRowIndices;

    return {
      type: 'SELECT',
      tableName: table.name,
      selectedColumns: selectColsRaw === '*' ? ['*'] : (resolvedSelectedCols.length > 0 ? resolvedSelectedCols : selectedColumns),
      matchedRowIndices: finalMatchedRowIndices,
      aggregates,
      queryText: stmtText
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

  function evaluateSQL(sqlText) {
    const errors = [];
    const statements = splitStatements(sqlText, errors);
    const databases = new Map();
    const implicitTables = new Map();
    let activeDbKey = null;
    let activeSelect = null;
    let lastAction = null;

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

    for (const stmt of statements) {
      const text = stmt.text;
      if (/^CREATE\s+DATABASE\b/i.test(text)) {
        activeSelect = null;
        const m = text.match(/^CREATE\s+DATABASE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
        if (m) {
          if (!stmt.complete && !stmt.hasTrailingSpace) {
            continue;
          }
          const dbName = unquoteIdent(m[1]);
          const dbKey = dbName.toLowerCase();
          if (!databases.has(dbKey)) {
            databases.set(dbKey, { name: dbName, tables: new Map(), isExplicit: true });
          }
          if (activeDbKey === null) {
            activeDbKey = dbKey;
          }
          lastAction = { type: 'CREATE_DB', dbName };
        } else if (stmt.complete) {
          errors.push({
            ...findSpanInStmt(stmt, /^CREATE\s+DATABASE\b/i),
            message: 'يرجى تحديد اسم قاعدة البيانات — مثال: CREATE DATABASE school_db;'
          });
        }
      } else if (/^USE\b/i.test(text)) {
        activeSelect = null;
        const m = text.match(/^USE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
        if (m) {
          const dbName = unquoteIdent(m[1]);
          const dbKey = dbName.toLowerCase();
          if (databases.has(dbKey)) {
            activeDbKey = dbKey;
            lastAction = { type: 'USE_DB', dbName: databases.get(dbKey).name };
          } else if (stmt.complete || stmt.hasTrailingSpace) {
            errors.push({
              ...findSpanInStmt(stmt, /^USE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i, 1),
              message: `قاعدة البيانات "${dbName}" غير موجودة — أنشئها أولاً عبر CREATE DATABASE`
            });
            lastAction = { type: 'ERROR', message: `قاعدة البيانات "${dbName}" غير موجودة` };
          }
        }
      } else if (/^DROP\s+DATABASE\b/i.test(text)) {
        activeSelect = null;
        const m = text.match(/^DROP\s+DATABASE\s+(?:IF\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
        if (m) {
          const dbName = unquoteIdent(m[1]);
          const dbKey = dbName.toLowerCase();
          if (!/\bIF\s+EXISTS\b/i.test(text) && !databases.has(dbKey) && stmt.complete) {
            errors.push({
              ...findSpanInStmt(stmt, /^DROP\s+DATABASE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i, 1),
              message: `قاعدة البيانات "${dbName}" غير موجودة للحذف`
            });
          } else {
            databases.delete(dbKey);
            if (activeDbKey === dbKey) {
              activeDbKey = databases.size > 0 ? databases.keys().next().value : null;
            }
            lastAction = { type: 'DROP_DB', dbName };
          }
        }
      } else if (/^CREATE\s+TABLE\b/i.test(text)) {
        activeSelect = null;
        const hm = text.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF.]+[`"\]]?)/i);
        const ctx = getTargetTables(hm ? hm[1] : '');
        lastAction = handleCreateTable(text, stmt.complete, ctx.tables);
      } else if (/^ALTER\s+TABLE\b/i.test(text)) {
        activeSelect = null;
        const ctx = getTargetTables('');
        lastAction = handleAlterTable(text, ctx.tables);
        if (lastAction && lastAction.type === 'ERROR') {
          errors.push({
            ...findSpanInStmt(stmt, /^ALTER\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i, 1),
            message: lastAction.message
          });
        }
      } else if (/^DROP\s+TABLE\b/i.test(text)) {
        activeSelect = null;
        const ctx = getTargetTables('');
        const m = text.match(/^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i);
        if (m) {
          const tblName = unquoteIdent(m[1]);
          if (!/\bIF\s+EXISTS\b/i.test(text) && !ctx.tables.has(tblName.toLowerCase()) && stmt.complete) {
            errors.push({
              ...findSpanInStmt(stmt, /^DROP\s+TABLE\s+([`"\[]?[\w\u0600-\u06FF]+[`"\]]?)/i, 1),
              message: `الجدول "${tblName}" غير موجود للحذف`
            });
          } else {
            ctx.tables.delete(tblName.toLowerCase());
            lastAction = { type: 'DROP', tableName: tblName };
          }
        }
      } else if (/^INSERT\s+INTO\b/i.test(text)) {
        activeSelect = null;
        const ctx = getTargetTables('');
        lastAction = handleInsert(stmt, ctx.tables, errors);
      } else if (/^UPDATE\b/i.test(text)) {
        activeSelect = null;
        const ctx = getTargetTables('');
        lastAction = handleUpdate(text, ctx.tables);
      } else if (/^DELETE\s+FROM\b/i.test(text)) {
        activeSelect = null;
        const ctx = getTargetTables('');
        lastAction = handleDelete(text, ctx.tables);
      } else if (/^SELECT\b/i.test(text)) {
        const ctx = getTargetTables('');
        const res = handleSelect(stmt, ctx.tables, errors);
        if (res && res.type === 'SELECT') {
          res.dbName = ctx.dbName;
          activeSelect = res;
          lastAction = res;
        } else if (res) {
          lastAction = res;
        }
      } else if (stmt.complete || /\s/.test(text)) {
        const firstWordMatch = text.match(/^([A-Za-z_]+)/);
        const badWord = firstWordMatch ? firstWordMatch[1] : text.split(/\s+/)[0];
        if (!/^(CREATE|USE|INSERT|SELECT|UPDATE|DELETE|ALTER|DROP)$/i.test(badWord)) {
          errors.push({
            ...findSpanInStmt(stmt, /^(\S+)/, 1),
            message: `أمر SQL غير معروف: "${badWord}"`
          });
          lastAction = { type: 'ERROR', message: `أمر SQL غير معروف: "${badWord}"` };
        }
      }
    }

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
      errors
    };
  }

  global.SQLEngine = {
    evaluateSQL
  };
})(window);

