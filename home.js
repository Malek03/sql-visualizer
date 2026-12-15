(function () {
  'use strict';

  const btnThemeToggle = document.getElementById('btnThemeToggle');
  const themeIcon = document.getElementById('themeIcon');
  const themeLabel = document.getElementById('themeLabel');

  // Theme Management (Synced with SQL Visual Studio)
  function applyTheme(theme) {
    const isLight = theme === 'light';
    if (isLight) {
      document.documentElement.setAttribute('data-theme', 'light');
      themeIcon.textContent = 'dark_mode';
      themeLabel.textContent = 'الوضع الداكن';
    } else {
      document.documentElement.removeAttribute('data-theme');
      themeIcon.textContent = 'light_mode';
      themeLabel.textContent = 'الوضع الفاتح';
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
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    applyTheme(isLight ? 'dark' : 'light');
  });

  // Hero Row-by-Row -> Table -> SQL Emblem Animation
  const animTable = document.getElementById('heroAnimTable');
  const rows = Array.from(document.querySelectorAll('#heroAnimTable .anim-tr'));
  const sqlEmblem = document.getElementById('heroSqlEmblem');
  const stageLabel = document.getElementById('heroStageLabel');
  const progressBar = document.getElementById('heroProgressBar');

  function runHeroSequence() {
    // Reset state
    animTable.classList.remove('dimmed');
    sqlEmblem.classList.remove('visible');
    rows.forEach((r) => {
      r.classList.remove('visible', 'glow');
    });
    progressBar.style.width = '8%';
    stageLabel.textContent = 'CREATE TABLE students (...)';

    // Row 1..4 appear sequentially
    rows.forEach((row, idx) => {
      setTimeout(() => {
        row.classList.add('visible');
        stageLabel.textContent = `INSERT INTO students — Row ${idx + 1}`;
        progressBar.style.width = `${22 + idx * 14}%`;
      }, 500 + idx * 550);
    });

    // Highlight top row (SELECT MAX(grade))
    setTimeout(() => {
      rows[0].classList.add('glow');
      rows[3].classList.add('glow');
      stageLabel.textContent = 'SELECT * FROM students WHERE grade >= 95;';
      progressBar.style.width = '78%';
    }, 2900);

    // Reveal SQL Emblem over table
    setTimeout(() => {
      animTable.classList.add('dimmed');
      sqlEmblem.classList.add('visible');
      stageLabel.textContent = 'SQL Visual Studio';
      progressBar.style.width = '100%';
    }, 4100);
  }

  runHeroSequence();
  setInterval(runHeroSequence, 6800);
})();

