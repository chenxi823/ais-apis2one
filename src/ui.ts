export function renderAdminUiHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>AIS APIs2One — Gemini API 轮询控制台</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23181524'/%3E%3Ctext x='16' y='23' text-anchor='middle' font-family='sans-serif' font-size='20' font-weight='bold' fill='%23d8ff49'%3EAI%3C/text%3E%3C/svg%3E" />
  <style>
    :root {
      --nav-bg: #181524;
      --nav-surface: #231f35;
      --nav-border: #2f2a46;
      --bg: #f6f5fa;
      --surface: #ffffff;
      --surface-soft: #f3effd;
      --surface-tint: #faf9fe;
      --ink: #181524;
      --ink-2: #433e56;
      --muted: #76708c;
      --border: #dfd9ec;
      --border-strong: #181524;
      --purple: #8e4dff;
      --purple-dark: #7433eb;
      --purple-soft: #ede3ff;
      --purple-mid: #cbb2ff;
      --lime: #d8ff49;
      --lime-hover: #cbff24;
      --ok: #15803d;
      --ok-bg: #dcfce7;
      --warn: #b45309;
      --warn-bg: #fef3c7;
      --err: #be123c;
      --err-bg: #ffe4e6;
      --radius: 4px;
      --shadow-sm: 0 2px 0 rgba(24, 21, 36, 0.06);
      --shadow: 0 8px 28px rgba(24, 21, 36, 0.08);
      --mono: "JetBrains Mono", "Cascadia Code", "Fira Code", Consolas, ui-monospace, monospace;
      --sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    }

    * { box-sizing: border-box; }

    html, body {
      margin: 0;
      padding: 0;
      min-height: 100vh;
      font-family: var(--sans);
      color: var(--ink);
      background-color: var(--bg);
      background-image:
        radial-gradient(circle at 86% 14%, rgba(142, 77, 255, 0.09) 0%, transparent 40%),
        radial-gradient(circle at 12% 88%, rgba(216, 255, 73, 0.16) 0%, transparent 38%),
        linear-gradient(to right, rgba(24, 21, 36, 0.032) 1px, transparent 1px),
        linear-gradient(to bottom, rgba(24, 21, 36, 0.032) 1px, transparent 1px);
      background-size: 100% 100%, 100% 100%, 36px 36px, 36px 36px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }

    .hidden { display: none !important; }
    .mono { font-family: var(--mono); }

    /* =====================================================================
       Login View (Cyber-Editorial Light Tech)
       ===================================================================== */
    .login-wrap {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .login-card {
      width: 100%;
      max-width: 440px;
      background: var(--surface);
      border: 1.5px solid var(--border-strong);
      border-radius: var(--radius);
      box-shadow: 6px 6px 0 rgba(24, 21, 36, 0.92);
      overflow: hidden;
    }
    .login-card-top {
      background: var(--nav-bg);
      color: #ffffff;
      padding: 16px 24px;
      display: flex;
      align-items: center;
      gap: 12px;
      border-bottom: 1.5px solid var(--border-strong);
    }
    .brand-mark {
      width: 34px;
      height: 34px;
      background: var(--purple);
      color: #ffffff;
      border-radius: 4px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-family: var(--mono);
      font-weight: 900;
      font-size: 15px;
      letter-spacing: -0.04em;
      flex-shrink: 0;
      box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.22);
    }
    .login-body {
      padding: 28px 26px 26px;
    }
    .login-eyebrow {
      font-family: var(--mono);
      font-size: 11px;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--purple-dark);
      margin-bottom: 8px;
      font-weight: 700;
    }
    .login-title {
      margin: 0 0 10px;
      font-size: 28px;
      font-weight: 900;
      letter-spacing: -0.03em;
      line-height: 1.1;
    }
    .login-highlight {
      display: inline-block;
      background: var(--lime);
      border: 1.5px solid var(--border-strong);
      padding: 4px 12px;
      font-size: 13px;
      font-weight: 800;
      color: var(--ink);
      margin-bottom: 20px;
    }

    /* =====================================================================
       Top Navigation Bar (Obsidian Bar + 2-Line Tabs)
       ===================================================================== */
    .app-shell {
      min-height: 100vh;
      display: flex;
      flex-direction: column;
    }
    .top-nav {
      position: sticky;
      top: 0;
      z-index: 60;
      background: var(--nav-bg);
      color: #ffffff;
      border-bottom: 1px solid var(--nav-border);
      box-shadow: 0 4px 18px rgba(16, 13, 28, 0.18);
    }
    .top-nav-inner {
      max-width: 1320px;
      margin: 0 auto;
      padding: 0 20px;
      min-height: 60px;
      display: flex;
      align-items: stretch;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }
    .nav-left {
      display: flex;
      align-items: stretch;
      gap: 22px;
      flex-wrap: wrap;
    }
    .nav-brand {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 0;
      user-select: none;
    }
    .nav-brand-text {
      display: flex;
      flex-direction: column;
      line-height: 1.15;
    }
    .nav-brand-title {
      font-size: 15px;
      font-weight: 800;
      letter-spacing: -0.01em;
      color: #ffffff;
    }
    .nav-brand-sub {
      font-family: var(--mono);
      font-size: 9.5px;
      letter-spacing: 0.12em;
      color: #a9a1c4;
      text-transform: uppercase;
      margin-top: 2px;
    }
    .nav-tabs {
      display: flex;
      align-items: stretch;
      gap: 4px;
    }
    .nav-tab {
      position: relative;
      appearance: none;
      border: none;
      background: transparent;
      color: #cbc4df;
      padding: 10px 18px;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: flex-start;
      gap: 2px;
      transition: background 0.15s ease, color 0.15s ease;
      border-radius: 0;
      min-height: 60px;
    }
    .nav-tab:hover {
      background: rgba(142, 77, 255, 0.12);
      color: #ffffff;
    }
    .nav-tab.active {
      background: rgba(142, 77, 255, 0.24);
      color: #ffffff;
    }
    .nav-tab.active::after {
      content: "";
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 3px;
      background: var(--lime);
    }
    .nav-tab-zh {
      font-size: 14px;
      font-weight: 700;
      line-height: 1.2;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .nav-tab-en {
      font-family: var(--mono);
      font-size: 10px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #9e96b8;
      font-weight: 500;
    }
    .nav-tab.active .nav-tab-en {
      color: #d6c5ff;
    }
    .nav-count {
      font-family: var(--mono);
      font-size: 10.5px;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 2px;
      background: rgba(255, 255, 255, 0.1);
      color: #e4def7;
    }
    .nav-tab.active .nav-count {
      background: var(--lime);
      color: var(--ink);
    }

    .nav-right {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 0;
    }
    .nav-toggle {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: #c2bad8;
      background: var(--nav-surface);
      border: 1px solid var(--nav-border);
      padding: 5px 10px;
      border-radius: 3px;
      cursor: pointer;
      user-select: none;
    }
    .nav-toggle input {
      accent-color: var(--lime);
      margin: 0;
      cursor: pointer;
    }
    .nav-btn {
      appearance: none;
      background: var(--nav-surface);
      color: #ebe7f7;
      border: 1px solid var(--nav-border);
      padding: 6px 12px;
      border-radius: 3px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .nav-btn:hover {
      border-color: var(--purple-mid);
      color: #ffffff;
      background: #2c2644;
    }
    .nav-btn-logout:hover {
      border-color: #fb7185;
      color: #fecdd3;
      background: rgba(190, 18, 60, 0.22);
    }

    /* =====================================================================
       Main Container & Editorial Section Header
       ===================================================================== */
    .main-content {
      flex: 1;
      width: 100%;
      max-width: 1320px;
      margin: 0 auto;
      padding: 24px 20px 44px;
    }

    .page-header {
      margin-bottom: 20px;
    }
    .eyebrow-row {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 8px;
    }
    .eyebrow-tag {
      font-family: var(--mono);
      font-size: 11.5px;
      font-weight: 700;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: var(--purple-dark);
      white-space: nowrap;
    }
    .eyebrow-line {
      flex: 1;
      height: 1px;
      background: var(--border);
    }
    .eyebrow-star {
      color: var(--ink);
      font-size: 12px;
      line-height: 1;
    }
    .page-title-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
    }
    .page-title-group {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .page-title {
      margin: 0;
      font-size: 24px;
      font-weight: 900;
      letter-spacing: -0.025em;
      color: var(--ink);
    }
    .lime-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: var(--lime);
      color: var(--ink);
      border: 1.5px solid var(--border-strong);
      padding: 3px 11px;
      font-family: var(--mono);
      font-size: 12px;
      font-weight: 800;
      border-radius: 2px;
      white-space: nowrap;
    }
    .page-desc {
      margin: 6px 0 0;
      font-size: 13px;
      color: var(--muted);
    }

    /* =====================================================================
       Buttons & Form Controls
       ===================================================================== */
    button {
      font-family: inherit;
      cursor: pointer;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink);
      padding: 7px 14px;
      border-radius: var(--radius);
      font-size: 13px;
      font-weight: 600;
      transition: all 0.14s ease;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    button:hover:not(:disabled) {
      border-color: var(--purple);
      background: var(--surface-soft);
    }
    button:disabled {
      opacity: 0.52;
      cursor: not-allowed;
    }
    .btn-lime {
      background: var(--lime);
      border: 1.5px solid var(--border-strong);
      color: var(--ink);
      font-weight: 800;
      box-shadow: 2px 2px 0 rgba(24, 21, 36, 0.9);
    }
    .btn-lime:hover:not(:disabled) {
      background: var(--lime-hover);
      border-color: var(--border-strong);
      transform: translate(-1px, -1px);
      box-shadow: 3px 3px 0 rgba(24, 21, 36, 0.92);
    }
    .btn-purple {
      background: var(--purple);
      border-color: var(--purple-dark);
      color: #ffffff;
    }
    .btn-purple:hover:not(:disabled) {
      background: var(--purple-dark);
      border-color: var(--purple-dark);
      color: #ffffff;
    }
    .btn-ok {
      background: var(--ok-bg);
      border-color: #86efac;
      color: var(--ok);
    }
    .btn-ok:hover:not(:disabled) {
      background: #bbf7d0;
      border-color: var(--ok);
    }
    .btn-danger {
      background: var(--err-bg);
      border-color: #fda4af;
      color: var(--err);
    }
    .btn-danger:hover:not(:disabled) {
      background: #fecdd3;
      border-color: var(--err);
    }
    .btn-sm {
      padding: 4px 10px;
      font-size: 12px;
    }
    .btn-icon {
      padding: 5px 8px;
      min-width: 32px;
      height: 30px;
      border-color: var(--border);
      background: var(--surface);
      color: var(--ink-2);
    }
    .btn-icon.is-revealed {
      background: var(--purple-soft);
      border-color: var(--purple);
      color: var(--purple-dark);
    }

    input[type="text"],
    input[type="password"],
    input[type="datetime-local"],
    textarea {
      width: 100%;
      background: var(--surface-tint);
      border: 1.5px solid var(--border);
      color: var(--ink);
      border-radius: var(--radius);
      padding: 9px 12px;
      font-size: 13.5px;
      font-family: inherit;
      outline: none;
      transition: border-color 0.14s ease, box-shadow 0.14s ease, background 0.14s ease;
    }
    input[type="text"]:focus,
    input[type="password"]:focus,
    input[type="datetime-local"]:focus,
    textarea:focus {
      background: #ffffff;
      border-color: var(--purple);
      box-shadow: 0 0 0 3px rgba(142, 77, 255, 0.14);
    }
    textarea {
      min-height: 112px;
      resize: vertical;
      font-family: var(--mono);
      font-size: 12.5px;
    }

    /* =====================================================================
       Stat Cards (Numbered Editorial Grid)
       ===================================================================== */
    .stats-grid {
      display: grid;
      grid-template-columns: repeat(6, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }
    .stats-grid-4 {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    @media (max-width: 1080px) {
      .stats-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .stats-grid-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 600px) {
      .stats-grid, .stats-grid-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    .stat-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 14px 15px 12px;
      box-shadow: var(--shadow-sm);
      display: flex;
      flex-direction: column;
      gap: 6px;
      position: relative;
      overflow: hidden;
    }
    .stat-card::after {
      content: "";
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 3px;
      background: var(--purple-soft);
    }
    .stat-card.accent-lime::after { background: var(--lime); }
    .stat-card.accent-purple::after { background: var(--purple); }
    .stat-card.accent-warn::after { background: #f59e0b; }
    .stat-card.accent-err::after { background: #f43f5e; }
    .stat-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .idx-chip {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 24px;
      height: 20px;
      padding: 0 6px;
      background: var(--ink);
      color: #ffffff;
      font-family: var(--mono);
      font-size: 11px;
      font-weight: 800;
      border-radius: 2px;
      letter-spacing: 0.02em;
    }
    .idx-chip-lime {
      background: var(--lime);
      color: var(--ink);
      border: 1px solid var(--ink);
    }
    .stat-label {
      font-size: 12px;
      font-weight: 700;
      color: var(--muted);
    }
    .stat-value {
      font-family: var(--mono);
      font-size: 26px;
      font-weight: 800;
      letter-spacing: -0.03em;
      line-height: 1.1;
      color: var(--ink);
      font-variant-numeric: tabular-nums;
    }
    .val-ok { color: var(--ok); }
    .val-warn { color: var(--warn); }
    .val-err { color: var(--err); }
    .val-purple { color: var(--purple-dark); }
    .stat-hint {
      font-size: 11.5px;
      color: var(--muted);
    }

    /* =====================================================================
       Panels & Tables
       ===================================================================== */
    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 18px 20px;
      margin-bottom: 18px;
      box-shadow: var(--shadow-sm);
    }
    .panel-featured {
      border: 1.5px solid var(--border-strong);
      box-shadow: 4px 4px 0 rgba(24, 21, 36, 0.08);
    }
    .panel-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
      margin-bottom: 14px;
      padding-bottom: 12px;
      border-bottom: 1px solid #ece8f5;
    }
    .panel-title-wrap {
      display: flex;
      align-items: center;
      gap: 9px;
      flex-wrap: wrap;
    }
    .panel-title {
      margin: 0;
      font-size: 15.5px;
      font-weight: 800;
      color: var(--ink);
      letter-spacing: -0.01em;
    }
    .panel-sub {
      font-family: var(--mono);
      font-size: 11px;
      color: var(--muted);
    }

    .seg-tabs {
      display: inline-flex;
      background: #efebf8;
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 3px;
      gap: 3px;
    }
    .seg-btn {
      border: none;
      background: transparent;
      color: var(--ink-2);
      padding: 5px 12px;
      font-size: 12.5px;
      font-weight: 700;
      border-radius: 3px;
    }
    .seg-btn:hover:not(.active) {
      background: rgba(142, 77, 255, 0.1);
      border: none;
    }
    .seg-btn.active {
      background: var(--ink);
      color: var(--lime);
    }

    .form-row {
      display: grid;
      grid-template-columns: 1.8fr 1fr auto;
      gap: 10px;
      align-items: center;
    }
    .form-row-client {
      display: grid;
      grid-template-columns: 1fr 1.6fr auto auto;
      gap: 10px;
      align-items: center;
    }
    @media (max-width: 820px) {
      .form-row, .form-row-client { grid-template-columns: 1fr; }
    }

    .endpoints-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }
    @media (max-width: 780px) {
      .endpoints-grid { grid-template-columns: 1fr; }
    }
    .endpoint-item {
      background: var(--surface-tint);
      border: 1px solid var(--border);
      border-left: 4px solid var(--purple);
      border-radius: var(--radius);
      padding: 12px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .ep-label {
      font-size: 12px;
      font-weight: 700;
      color: var(--muted);
      margin-bottom: 4px;
    }
    .endpoint-item code {
      font-family: var(--mono);
      font-size: 12.5px;
      color: var(--ink);
      font-weight: 600;
      word-break: break-all;
    }

    .filter-bar {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      align-items: center;
    }
    .pill {
      padding: 5px 12px;
      border-radius: 3px;
      font-size: 12.5px;
      font-weight: 700;
      background: var(--surface-tint);
      border: 1px solid var(--border);
      color: var(--ink-2);
    }
    .pill.active {
      background: var(--purple);
      border-color: var(--purple-dark);
      color: #ffffff;
    }
    .actions-row {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      align-items: center;
    }

    .table-wrap {
      overflow-x: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    th {
      text-align: left;
      padding: 10px 10px;
      font-size: 11.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      background: #f8f6fc;
      border-top: 1px solid var(--border);
      border-bottom: 1.5px solid var(--border);
      white-space: nowrap;
    }
    td {
      padding: 11px 10px;
      border-bottom: 1px solid #ede9f6;
      vertical-align: middle;
    }
    tbody tr {
      transition: background 0.12s ease;
    }
    tbody tr:hover {
      background: #faf8ff;
    }

    .badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 8px;
      border-radius: 2px;
      font-size: 11.5px;
      font-weight: 700;
      white-space: nowrap;
      border: 1px solid transparent;
    }
    .badge-active { background: var(--ok-bg); color: var(--ok); border-color: #86efac; }
    .badge-cooldown { background: var(--warn-bg); color: var(--warn); border-color: #fcd34d; }
    .badge-invalid { background: var(--err-bg); color: var(--err); border-color: #fda4af; }
    .badge-disabled { background: #efedf5; color: #5c5770; border-color: #d6d2e4; }
    .badge-proto {
      background: var(--purple-soft);
      color: var(--purple-dark);
      border-color: var(--purple-mid);
      font-family: var(--mono);
      font-size: 11px;
      text-transform: uppercase;
    }

    .sub-text {
      color: var(--muted);
      font-size: 11.5px;
    }
    .err-text {
      color: var(--err);
      font-size: 12px;
      max-width: 260px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .actions-cell {
      display: flex;
      gap: 5px;
      flex-wrap: wrap;
    }
    .empty-state {
      text-align: center;
      padding: 32px 12px;
      color: var(--muted);
      font-size: 13.5px;
    }

    .rate-bar-track {
      width: 88px;
      height: 5px;
      background: var(--purple-soft);
      border-radius: 1px;
      overflow: hidden;
      margin-top: 4px;
    }
    .rate-bar-fill {
      height: 100%;
      background: var(--purple);
    }

    /* =====================================================================
       Client Key Secret Cell (Asterisks + Eye Toggle)
       ===================================================================== */
    .secret-cell {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: nowrap;
    }
    .secret-code {
      font-family: var(--mono);
      font-size: 12.5px;
      padding: 4px 9px;
      border-radius: 3px;
      background: #f5f2fc;
      border: 1px solid var(--border);
      color: var(--ink);
      max-width: 380px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      user-select: all;
      letter-spacing: 0.04em;
    }
    .secret-code.is-masked {
      color: var(--muted);
      letter-spacing: 0.12em;
      user-select: none;
    }
    .secret-code.is-revealed {
      background: #faffdf;
      border-color: var(--ink);
      color: var(--ink);
      letter-spacing: 0;
    }

    /* =====================================================================
       Usage Monitor Stacked Bar Chart
       ===================================================================== */
    .usage-controls {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
      margin-bottom: 14px;
    }
    .range-group {
      display: inline-flex;
      gap: 4px;
      flex-wrap: wrap;
      background: #efebf8;
      padding: 3px;
      border-radius: var(--radius);
      border: 1px solid var(--border);
    }
    .range-btn {
      border: none;
      background: transparent;
      color: var(--ink-2);
      padding: 5px 12px;
      font-size: 12.5px;
      font-weight: 700;
      border-radius: 3px;
    }
    .range-btn:hover:not(.active) {
      background: rgba(142, 77, 255, 0.12);
    }
    .range-btn.active {
      background: var(--ink);
      color: var(--lime);
    }
    .custom-range-form {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .custom-range-form input[type="datetime-local"] {
      width: auto;
      padding: 5px 9px;
      font-size: 12px;
      font-family: var(--mono);
    }

    .chart-stage {
      position: relative;
      width: 100%;
      background: var(--surface-tint);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px 14px 10px;
      overflow: hidden;
    }
    .chart-svg-wrap {
      width: 100%;
      overflow-x: auto;
    }
    .chart-svg {
      display: block;
      width: 100%;
      min-width: 560px;
      height: 310px;
      user-select: none;
    }
    .chart-tooltip {
      position: absolute;
      pointer-events: none;
      z-index: 30;
      background: var(--nav-bg);
      color: #ffffff;
      border: 1.5px solid var(--lime);
      border-radius: 4px;
      padding: 10px 12px;
      min-width: 220px;
      max-width: 340px;
      box-shadow: 0 12px 30px rgba(16, 12, 28, 0.32);
      font-size: 12px;
    }
    .tt-time {
      font-family: var(--mono);
      font-size: 11px;
      color: var(--lime);
      font-weight: 700;
      margin-bottom: 6px;
      padding-bottom: 5px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.14);
    }
    .tt-total {
      display: flex;
      justify-content: space-between;
      font-weight: 800;
      margin-bottom: 4px;
      font-size: 12.5px;
    }
    .tt-sub {
      font-family: var(--mono);
      font-size: 11px;
      color: #c5bddb;
      margin-bottom: 6px;
      padding-bottom: 5px;
      border-bottom: 1px dashed rgba(255, 255, 255, 0.14);
    }
    .tt-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-top: 4px;
    }
    .tt-row-detail {
      font-family: var(--mono);
      font-size: 10.5px;
      color: #a9a1c4;
      padding-left: 15px;
      margin-top: 1px;
    }
    .token-cell {
      font-family: var(--mono);
      font-size: 12px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .token-cache-chip {
      display: inline-block;
      margin-top: 2px;
      padding: 1px 6px;
      border-radius: 2px;
      font-size: 10.5px;
      font-weight: 700;
      background: var(--ok-bg);
      color: var(--ok);
      border: 1px solid #86efac;
    }
    .tt-model {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-family: var(--mono);
      font-size: 11.5px;
      color: #e4dff4;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .tt-dot {
      width: 9px;
      height: 9px;
      border-radius: 2px;
      flex-shrink: 0;
    }
    .tt-count {
      font-family: var(--mono);
      font-weight: 700;
      color: #ffffff;
      flex-shrink: 0;
    }

    .legend-bar {
      margin-top: 14px;
      padding-top: 12px;
      border-top: 1px dashed var(--border);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .legend-title {
      font-family: var(--mono);
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      color: var(--muted);
      margin-right: 4px;
    }
    .legend-item {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 4px 10px;
      border-radius: 3px;
      border: 1px solid var(--border);
      background: var(--surface);
      font-size: 12px;
      cursor: pointer;
      transition: all 0.14s ease;
    }
    .legend-item:hover {
      border-color: var(--purple);
      background: var(--surface-soft);
    }
    .legend-item.active-focus {
      border-color: var(--ink);
      background: var(--lime);
      font-weight: 700;
    }
    .legend-item.dimmed {
      opacity: 0.42;
    }
    .legend-swatch {
      width: 11px;
      height: 11px;
      border-radius: 2px;
      border: 1px solid rgba(24, 21, 36, 0.25);
      flex-shrink: 0;
    }
    .legend-count {
      font-family: var(--mono);
      font-size: 11.5px;
      color: var(--muted);
      font-weight: 700;
    }
    .legend-item.active-focus .legend-count {
      color: var(--ink);
    }

    /* =====================================================================
       Bottom Dark Status Bar (Reference Ticker Inspiration)
       ===================================================================== */
    .bottom-ticker {
      background: var(--nav-bg);
      color: #cbc4df;
      border-top: 1px solid var(--nav-border);
      padding: 10px 20px;
      font-size: 12px;
    }
    .bottom-ticker-inner {
      max-width: 1320px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 14px;
    }
    .ticker-items {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 18px;
    }
    .ticker-item {
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }
    .ticker-num {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: var(--lime);
      color: var(--ink);
      font-family: var(--mono);
      font-size: 10.5px;
      font-weight: 900;
      padding: 1px 5px;
      border-radius: 2px;
    }
    .ticker-val {
      font-family: var(--mono);
      font-size: 11.5px;
      color: #ffffff;
    }

    /* =====================================================================
       Toast Notifications
       ===================================================================== */
    .toast-box {
      position: fixed;
      right: 18px;
      bottom: 54px;
      z-index: 999;
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-width: 390px;
    }
    .toast {
      background: var(--nav-bg);
      color: #ffffff;
      border: 1.5px solid var(--nav-border);
      border-left: 4px solid var(--purple);
      padding: 11px 14px;
      border-radius: 4px;
      font-size: 13px;
      box-shadow: 0 10px 24px rgba(16, 12, 28, 0.25);
      animation: fadeIn 0.16s ease-out;
    }
    .toast.ok { border-left-color: var(--lime); }
    .toast.err { border-left-color: #fb7185; }
    .toast.warn { border-left-color: #fbbf24; }
    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
  </style>
</head>
<body>
  <!-- =================================================================== -->
  <!-- Login View                                                          -->
  <!-- =================================================================== -->
  <div id="loginView" class="login-wrap hidden">
    <div class="login-card">
      <div class="login-card-top">
        <div class="brand-mark">AI</div>
        <div class="nav-brand-text">
          <span class="nav-brand-title">AIS APIs2One</span>
          <span class="nav-brand-sub">GEMINI KEY ROUTER</span>
        </div>
      </div>
      <div class="login-body">
        <div class="login-eyebrow">// ADMIN CONSOLE AUTH</div>
        <h1 class="login-title">API 轮询管理控制台</h1>
        <div class="login-highlight">Google AI Studio · 多 Key 智能调度与用量监控</div>
        <form id="loginForm">
          <div style="margin-bottom: 14px;">
            <input id="passwordInput" type="password" placeholder="请输入管理密码（ADMIN_KEY / AUTH_KEY）" autocomplete="current-password" required />
          </div>
          <button id="loginBtn" type="submit" class="btn-lime" style="width: 100%; padding: 10px;">登录管理控制台</button>
          <div id="loginError" style="color: var(--err); font-size: 13px; font-weight: 600; margin-top: 10px; min-height: 20px;"></div>
        </form>
      </div>
    </div>
  </div>

  <!-- =================================================================== -->
  <!-- Main Application Shell                                              -->
  <!-- =================================================================== -->
  <div id="appView" class="app-shell hidden">
    <!-- Top Dark Tabbed Navigation Bar -->
    <header class="top-nav">
      <div class="top-nav-inner">
        <div class="nav-left">
          <div class="nav-brand">
            <div class="brand-mark">AI</div>
            <div class="nav-brand-text">
              <span class="nav-brand-title">AIS APIs2One</span>
              <span class="nav-brand-sub">GEMINI KEY ROUTER</span>
            </div>
          </div>

          <nav class="nav-tabs" id="mainNavTabs" aria-label="主功能导航">
            <button type="button" class="nav-tab active" data-page="pool">
              <span class="nav-tab-zh">API池 <span class="nav-count" id="navPoolCount">0</span></span>
              <span class="nav-tab-en">API POOL</span>
            </button>
            <button type="button" class="nav-tab" data-page="keys">
              <span class="nav-tab-zh">我的密钥 <span class="nav-count" id="navClientKeysCount">0</span></span>
              <span class="nav-tab-en">ACCESS KEYS</span>
            </button>
            <button type="button" class="nav-tab" data-page="usage">
              <span class="nav-tab-zh">用量监控</span>
              <span class="nav-tab-en">USAGE MONITOR</span>
            </button>
          </nav>
        </div>

        <div class="nav-right">
          <label class="nav-toggle">
            <input id="autoRefreshChk" type="checkbox" checked />
            10s 自动刷新
          </label>
          <button id="refreshBtn" type="button" class="nav-btn">刷新</button>
          <button id="logoutBtn" type="button" class="nav-btn nav-btn-logout">退出</button>
        </div>
      </div>
    </header>

    <main class="main-content">
      <!-- =============================================================== -->
      <!-- PAGE 1: API池 (API POOL)                                        -->
      <!-- =============================================================== -->
      <section id="page-pool" class="page-section">
        <div class="page-header">
          <div class="eyebrow-row">
            <span class="eyebrow-tag">// 01 · API POOL · GOOGLE AI STUDIO</span>
            <span class="eyebrow-line"></span>
            <span class="eyebrow-star">&#10022;</span>
          </div>
          <div class="page-title-row">
            <div class="page-title-group">
              <h1 class="page-title">API 池管理</h1>
              <span class="lime-badge" id="poolStatusBadge">可用 0 / 总计 0</span>
            </div>
          </div>
          <p class="page-desc">集中管理所有上游 Google AI Studio API Key，自动按 LRU 轮询、分模型限流冷却与故障切换。</p>
        </div>

        <!-- 6 Stat Cards -->
        <div class="stats-grid">
          <div class="stat-card accent-purple">
            <div class="stat-head">
              <span class="stat-label">Key 总数</span>
              <span class="idx-chip">01</span>
            </div>
            <div class="stat-value" id="statTotal">0</div>
            <div class="stat-hint" id="statDisabledHint">已禁用 0</div>
          </div>
          <div class="stat-card accent-lime">
            <div class="stat-head">
              <span class="stat-label">当前可用</span>
              <span class="idx-chip">02</span>
            </div>
            <div class="stat-value val-ok" id="statActive">0</div>
            <div class="stat-hint">可立即参与轮询</div>
          </div>
          <div class="stat-card accent-warn">
            <div class="stat-head">
              <span class="stat-label">冷却中</span>
              <span class="idx-chip">03</span>
            </div>
            <div class="stat-value val-warn" id="statCooldown">0</div>
            <div class="stat-hint">限流/退避自动恢复</div>
          </div>
          <div class="stat-card accent-err">
            <div class="stat-head">
              <span class="stat-label">已失效</span>
              <span class="idx-chip">04</span>
            </div>
            <div class="stat-value val-err" id="statInvalid">0</div>
            <div class="stat-hint">需检查或清理</div>
          </div>
          <div class="stat-card accent-purple">
            <div class="stat-head">
              <span class="stat-label">累计请求</span>
              <span class="idx-chip">05</span>
            </div>
            <div class="stat-value val-purple" id="statRequests">0</div>
            <div class="stat-hint" id="statSuccessRate">成功率 —</div>
          </div>
          <div class="stat-card">
            <div class="stat-head">
              <span class="stat-label">自动故障切换</span>
              <span class="idx-chip">06</span>
            </div>
            <div class="stat-value" id="statFailovers">0</div>
            <div class="stat-hint">本次运行累计切换</div>
          </div>
        </div>

        <!-- Add Google AI Studio API Keys Panel -->
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title-wrap">
              <span class="idx-chip idx-chip-lime">+</span>
              <h2 class="panel-title">录入 Google AI Studio API Key</h2>
            </div>
            <div class="seg-tabs">
              <button type="button" class="seg-btn active" data-tab="single">单条录入</button>
              <button type="button" class="seg-btn" data-tab="batch">批量导入</button>
            </div>
          </div>

          <form id="singleAddForm">
            <div class="form-row">
              <input id="singleKeyInput" type="text" placeholder="粘贴 API Key（支持 AIza... / AQ.... 等格式）" autocomplete="off" spellcheck="false" required />
              <input id="singleNameInput" type="text" placeholder="备注名称（可选，如 账号1）" maxlength="64" />
              <button id="singleAddBtn" type="submit" class="btn-lime">添加 Key</button>
            </div>
          </form>

          <form id="batchAddForm" class="hidden">
            <textarea id="batchKeysInput" placeholder="每行一条 Key，支持以下格式：&#10;AQ.SAMPLExxxxxxxxxxxxxxxxxxxxxxxxx&#10;AIzaSyxxxxxxxxxxxxxxxxxxxxxxxxx&#10;小号A,AQ.SAMPLExxxxxxxxxxxxxxxxxxxxxxxxx&#10;# 以 # 开头的行为注释，会自动忽略"></textarea>
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-top:10px;">
              <span class="sub-text">重复录入已存在的 Key 会自动更新备注并重新激活</span>
              <button id="batchAddBtn" type="submit" class="btn-lime">批量导入</button>
            </div>
          </form>
        </div>

        <!-- Key List Panel -->
        <div class="panel panel-featured">
          <div class="panel-header">
            <div class="filter-bar" id="filterBar">
              <button type="button" class="pill active" data-filter="all">全部</button>
              <button type="button" class="pill" data-filter="active">可用</button>
              <button type="button" class="pill" data-filter="cooldown">冷却中</button>
              <button type="button" class="pill" data-filter="invalid">失效</button>
              <button type="button" class="pill" data-filter="disabled">已禁用</button>
            </div>
            <div class="actions-row">
              <button id="testAllBtn" type="button" class="btn-purple">批量测活</button>
              <button id="resetAllBtn" type="button" class="btn-ok">一键恢复全部</button>
              <button id="deleteInvalidBtn" type="button" class="btn-danger">清理失效 Key</button>
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID / 备注</th>
                  <th>API Key</th>
                  <th>状态</th>
                  <th>调用统计</th>
                  <th>最近使用</th>
                  <th>最近错误</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody id="keysTbody">
                <tr><td colspan="7" class="empty-state">加载中...</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <!-- =============================================================== -->
      <!-- PAGE 2: 我的密钥 (ACCESS KEYS)                                   -->
      <!-- =============================================================== -->
      <section id="page-keys" class="page-section hidden">
        <div class="page-header">
          <div class="eyebrow-row">
            <span class="eyebrow-tag">// 02 · ACCESS KEYS · CLIENT AUTHENTICATION</span>
            <span class="eyebrow-line"></span>
            <span class="eyebrow-star">&#10022;</span>
          </div>
          <div class="page-title-row">
            <div class="page-title-group">
              <h1 class="page-title">我的密钥</h1>
              <span class="lime-badge" id="clientKeysBadge">已启用 0 / 总计 0</span>
            </div>
          </div>
          <p class="page-desc">管理用于客户端调用本代理接口（OpenAI 兼容 / Gemini 原生协议）的鉴权密钥，支持随时创建、显隐查看、禁用或删除。</p>
        </div>

        <!-- Client Connection Endpoints -->
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title-wrap">
              <span class="idx-chip">01</span>
              <h2 class="panel-title">客户端接入地址</h2>
              <span class="panel-sub">搭配下方任意「已启用」调用密钥即可接入</span>
            </div>
          </div>
          <div class="endpoints-grid">
            <div class="endpoint-item">
              <div>
                <div class="ep-label">OpenAI 兼容接口（Cherry Studio / Cursor / OpenAI SDK）</div>
                <code id="openaiUrl"></code>
              </div>
              <button type="button" class="btn-sm" data-copy-target="openaiUrl">复制</button>
            </div>
            <div class="endpoint-item">
              <div>
                <div class="ep-label">Gemini 原生接口（@google/genai / Cherry Studio Gemini）</div>
                <code id="geminiUrl"></code>
              </div>
              <button type="button" class="btn-sm" data-copy-target="geminiUrl">复制</button>
            </div>
          </div>
        </div>

        <!-- Add New Client Access Key -->
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title-wrap">
              <span class="idx-chip idx-chip-lime">+</span>
              <h2 class="panel-title">新增调用密钥</h2>
              <span class="panel-sub">留空将由服务器自动生成高强度随机密钥</span>
            </div>
          </div>
          <form id="addClientKeyForm">
            <div class="form-row-client">
              <input id="clientKeyNameInput" type="text" placeholder="备注名称（如 Cherry Studio / Cursor）" maxlength="64" />
              <input id="clientKeyTokenInput" type="text" class="mono" placeholder="自定义密钥（可选，留空自动生成 sk-ais-...）" autocomplete="off" spellcheck="false" />
              <button id="genClientKeyBtn" type="button">随机生成</button>
              <button id="addClientKeyBtn" type="submit" class="btn-lime">添加密钥</button>
            </div>
          </form>
        </div>

        <!-- Client Keys Table -->
        <div class="panel panel-featured">
          <div class="panel-header">
            <div class="panel-title-wrap">
              <span class="idx-chip">02</span>
              <h2 class="panel-title">调用密钥列表</h2>
              <span class="panel-sub">点击密钥旁的眼睛图标即可切换显示/隐藏真实内容</span>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>编号 / 备注</th>
                  <th>密钥内容</th>
                  <th>状态</th>
                  <th>累计调用</th>
                  <th>最近使用</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody id="clientKeysTbody">
                <tr><td colspan="6" class="empty-state">加载中...</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <!-- =============================================================== -->
      <!-- PAGE 3: 用量监控 (USAGE MONITOR)                                 -->
      <!-- =============================================================== -->
      <section id="page-usage" class="page-section hidden">
        <div class="page-header">
          <div class="eyebrow-row">
            <span class="eyebrow-tag">// 03 · USAGE MONITOR · TOKEN &amp; CALL ANALYTICS</span>
            <span class="eyebrow-line"></span>
            <span class="eyebrow-star">&#10022;</span>
          </div>
          <div class="page-title-row">
            <div class="page-title-group">
              <h1 class="page-title">用量监控</h1>
              <span class="lime-badge" id="usageSummaryBadge">近 24 小时 · 0 Token</span>
            </div>
          </div>
          <p class="page-desc">按时间段汇总各模型的输入/输出 Token 用量、缓存命中率与调用次数，支持快速筛选或自定义区间，并查看最近 50 次调用明细。</p>
        </div>

        <!-- Top Stacked Bar Chart Panel -->
        <div class="panel panel-featured">
          <div class="panel-header">
            <div class="panel-title-wrap">
              <span class="idx-chip idx-chip-lime">01</span>
              <h2 class="panel-title" id="usageChartTitle">模型 Token 用量趋势（按时间堆叠）</h2>
              <span class="panel-sub" id="usageWindowMeta">横轴：时间 · 纵轴：Token 用量</span>
            </div>
            <div class="seg-tabs" id="usageMetricTabs" role="group" aria-label="图表统计维度">
              <button type="button" class="seg-btn active" data-usage-metric="tokens" aria-pressed="true">Token 用量</button>
              <button type="button" class="seg-btn" data-usage-metric="requests" aria-pressed="false">调用次数</button>
            </div>
          </div>

          <!-- Time Range Filters -->
          <div class="usage-controls">
            <div class="range-group" id="usageRangeBtns">
              <button type="button" class="range-btn" data-range="1h">近 1 小时</button>
              <button type="button" class="range-btn" data-range="6h">近 6 小时</button>
              <button type="button" class="range-btn active" data-range="24h">近 24 小时</button>
              <button type="button" class="range-btn" data-range="7d">近 7 天</button>
              <button type="button" class="range-btn" data-range="30d">近 30 天</button>
            </div>
            <form class="custom-range-form" id="customRangeForm">
              <input id="usageFromInput" type="datetime-local" aria-label="开始时间" />
              <span class="sub-text">至</span>
              <input id="usageToInput" type="datetime-local" aria-label="结束时间" />
              <button type="submit" class="btn-sm btn-purple">筛选区间</button>
            </form>
          </div>

          <!-- Usage KPI Mini Strip -->
          <div class="stats-grid stats-grid-4" style="margin-bottom: 14px;">
            <div class="stat-card accent-purple">
              <div class="stat-head">
                <span class="stat-label">输入 Token</span>
                <span class="idx-chip">01</span>
              </div>
              <div class="stat-value val-purple" id="usagePromptTokens">0</div>
              <div class="stat-hint" id="usageCachedHint">含缓存命中 0</div>
            </div>
            <div class="stat-card accent-purple">
              <div class="stat-head">
                <span class="stat-label">输出 Token</span>
                <span class="idx-chip">02</span>
              </div>
              <div class="stat-value" id="usageCompletionTokens">0</div>
              <div class="stat-hint" id="usageTotalTokensHint">总计 0 Token</div>
            </div>
            <div class="stat-card accent-lime">
              <div class="stat-head">
                <span class="stat-label">缓存命中率</span>
                <span class="idx-chip">03</span>
              </div>
              <div class="stat-value val-ok" id="usageCacheHitRate">—</div>
              <div class="stat-hint" id="usageCacheRatioHint">暂无输入 Token</div>
            </div>
            <div class="stat-card accent-warn">
              <div class="stat-head">
                <span class="stat-label">区间调用</span>
                <span class="idx-chip">04</span>
              </div>
              <div class="stat-value" id="usageTotalReq">0</div>
              <div class="stat-hint" id="usageSuccessRate">成功率 — · 切换 0 次</div>
            </div>
          </div>

          <!-- Stacked Bar Chart Stage -->
          <div class="chart-stage" id="chartStage">
            <div class="chart-svg-wrap" id="usageChartWrap"></div>
            <div id="chartTooltip" class="chart-tooltip hidden"></div>
          </div>

          <!-- Bottom Model Color Legend -->
          <div class="legend-bar" id="usageLegend">
            <span class="legend-title">模型颜色说明：</span>
            <span class="sub-text">暂无模型调用数据</span>
          </div>
        </div>

        <!-- Recent Polling & Failover Activity Log -->
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title-wrap">
              <span class="idx-chip">02</span>
              <h2 class="panel-title">最近轮询与自动切换记录</h2>
              <span class="panel-sub">内存实时保留最近 50 条</span>
            </div>
            <button id="clearLogBtn" type="button" class="btn-sm">清空日志</button>
          </div>
          <div class="table-wrap" tabindex="0" role="region" aria-label="最近轮询与自动切换记录">
            <table>
              <thead>
                <tr>
                  <th scope="col">时间</th>
                  <th scope="col">协议 / 模型</th>
                  <th scope="col">状态</th>
                  <th scope="col">命中 Key</th>
                  <th scope="col">Token</th>
                  <th scope="col">耗时 / 切换</th>
                  <th scope="col">说明</th>
                </tr>
              </thead>
              <tbody id="activityTbody">
                <tr><td colspan="7" class="empty-state">暂无请求记录</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </main>

    <!-- Bottom Dark Status Bar -->
    <footer class="bottom-ticker">
      <div class="bottom-ticker-inner">
        <div class="ticker-items">
          <span class="ticker-item">
            <span class="ticker-num">01</span>
            <span>上游</span>
            <span class="ticker-val" id="footerUpstream">https://generativelanguage.googleapis.com</span>
          </span>
          <span class="ticker-item">
            <span class="ticker-num">02</span>
            <span>出站</span>
            <span class="ticker-val" id="footerProxyMode">直连</span>
          </span>
          <span class="ticker-item">
            <span class="ticker-num">03</span>
            <span>重试上限</span>
            <span class="ticker-val" id="footerRetry">25 Keys · 竞速 3→5</span>
          </span>
        </div>
        <div class="ticker-item">
          <span class="ticker-num">LIVE</span>
          <span class="ticker-val">AIS APIs2One</span>
        </div>
      </div>
    </footer>
  </div>

  <div id="toastBox" class="toast-box"></div>

  <script>
    (() => {
      const BASE = location.pathname.replace(/\\/ui\\/?$/, "");
      const MODEL_PALETTE = [
        "#8e4dff",
        "#a8e619",
        "#06b6d4",
        "#f43f5e",
        "#f59e0b",
        "#10b981",
        "#3b82f6",
        "#d946ef",
        "#f97316",
        "#6366f1",
        "#14b8a6",
        "#ec4899"
      ];

      const EYE_OPEN_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
      const EYE_OFF_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/></svg>';

      const state = {
        page: "pool",
        keys: [],
        activity: [],
        clientKeys: [],
        revealedClientKeyIds: new Set(),
        filter: "all",
        serverTimeOffsetMs: 0,
        usageRange: "24h",
        usageMetric: "tokens",
        usageCustomFrom: "",
        usageCustomTo: "",
        usageData: null,
        focusedModel: null
      };

      let refreshTimer = null;
      let countdownTimer = null;
      let sessionVersion = 0;
      const pendingLoads = new Map();

      const $ = (id) => document.getElementById(id);

      function esc(str) {
        return String(str ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");
      }

      function pad2(n) {
        return String(n).padStart(2, "0");
      }

      function toast(msg, type = "info") {
        const box = $("toastBox");
        const el = document.createElement("div");
        el.className = "toast " + type;
        el.textContent = msg;
        box.appendChild(el);
        setTimeout(() => el.remove(), 3800);
      }

      function formatTime(iso) {
        if (!iso) return "—";
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return "—";
        return pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
      }

      function formatDuration(ms) {
        const sec = Math.max(0, Math.ceil(ms / 1000));
        if (sec < 60) return sec + "s";
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        return m + "m" + (s ? s + "s" : "");
      }

      function formatCompactNumber(n) {
        const v = Number(n) || 0;
        if (v < 1000) return String(Math.round(v));
        if (v < 1e6) return Number((v / 1e3).toFixed(v >= 1e5 ? 0 : (v >= 1e4 ? 1 : 2))) + "K";
        if (v < 1e9) return Number((v / 1e6).toFixed(v >= 1e8 ? 1 : 2)) + "M";
        return Number((v / 1e9).toFixed(2)) + "B";
      }

      function formatExactNumber(n) {
        return (Number(n) || 0).toLocaleString("en-US");
      }

      function formatCacheRate(cached, prompt) {
        const p = Number(prompt) || 0;
        const c = Number(cached) || 0;
        if (p <= 0) return "—";
        return ((Math.min(c, p) / p) * 100).toFixed(1) + "%";
      }

      function toDatetimeLocalValue(ms) {
        const d = new Date(ms);
        return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + "T" + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
      }

      function formatBucketAxisLabel(startMs, bucketMs, spanMs) {
        const d = new Date(startMs);
        if (bucketMs >= 24 * 60 * 60 * 1000) {
          return pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
        }
        if (spanMs > 36 * 60 * 60 * 1000) {
          return pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":00";
        }
        return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
      }

      function formatBucketRangeLabel(startMs, endMs, bucketMs) {
        const s = new Date(startMs);
        const e = new Date(endMs);
        if (bucketMs >= 24 * 60 * 60 * 1000) {
          return s.getFullYear() + "-" + pad2(s.getMonth() + 1) + "-" + pad2(s.getDate());
        }
        return pad2(s.getMonth() + 1) + "-" + pad2(s.getDate()) + " " + pad2(s.getHours()) + ":" + pad2(s.getMinutes()) + " ~ " + pad2(e.getHours()) + ":" + pad2(e.getMinutes());
      }

      function getModelColor(modelName, index) {
        if (index < MODEL_PALETTE.length) return MODEL_PALETTE[index];
        let hash = 0;
        for (let i = 0; i < modelName.length; i++) {
          hash = ((hash << 5) - hash + modelName.charCodeAt(i)) | 0;
        }
        return MODEL_PALETTE[Math.abs(hash) % MODEL_PALETTE.length];
      }

      async function apiFetch(path, opts = {}) {
        const version = sessionVersion;
        const res = await fetch(BASE + path, {
          credentials: "same-origin",
          headers: {
            ...(opts.body ? { "Content-Type": "application/json" } : {}),
            ...(opts.headers || {}),
          },
          ...opts,
        });
        const data = await res.json().catch(() => null);
        if (version !== sessionVersion) throw new Error("登录状态已变更");
        if (res.status === 401 && path !== "/admin/login") {
          const message = "登录状态已失效，请重新登录";
          showLogin(message);
          throw new Error(message);
        }
        if (!res.ok) {
          throw new Error(data?.error || ("请求失败 (" + res.status + ")"));
        }
        if (!data) throw new Error("服务器响应格式无效");
        return data;
      }

      // Only the latest request for a resource may update the view.
      async function loadData(path, silent, render) {
        const resource = path.split("?")[0];
        const request = apiFetch(path);
        pendingLoads.set(resource, request);
        try {
          const data = await request;
          if (pendingLoads.get(resource) !== request) return false;
          render(data);
          return true;
        } catch (err) {
          if (!silent && pendingLoads.get(resource) === request) toast(err.message, "err");
          return false;
        } finally {
          if (pendingLoads.get(resource) === request) pendingLoads.delete(resource);
        }
      }

      function clearClientKeys() {
        pendingLoads.delete("/api/client-keys");
        state.clientKeys = [];
        state.revealedClientKeyIds.clear();
        $("clientKeysTbody").textContent = "";
      }

      function resolveInitialPage() {
        const h = (location.hash || "").replace(/^#/, "").trim();
        if (h === "pool" || h === "keys" || h === "usage") return h;
        return "pool";
      }

      function switchPage(page, pushHash = true) {
        if (page !== "pool" && page !== "keys" && page !== "usage") page = "pool";
        state.page = page;
        if (pushHash && location.hash !== "#" + page) {
          history.replaceState(null, "", "#" + page);
        }

        document.querySelectorAll("#mainNavTabs .nav-tab").forEach((btn) => {
          btn.classList.toggle("active", btn.dataset.page === page);
        });
        document.querySelectorAll(".page-section").forEach((sec) => {
          sec.classList.toggle("hidden", sec.id !== "page-" + page);
        });

        if (page !== "keys") clearClientKeys();
        if (page !== "usage") pendingLoads.delete("/api/usage");
        refreshCurrentPage();
      }

      function showLogin(message = "") {
        stopTimers();
        sessionVersion++;
        pendingLoads.clear();
        clearClientKeys();
        state.keys = [];
        state.activity = [];
        state.usageData = null;
        state.focusedModel = null;
        for (const id of ["singleAddForm", "batchAddForm", "addClientKeyForm"]) $(id).reset();
        for (const id of ["keysTbody", "activityTbody", "usageChartWrap", "usageLegend", "chartTooltip", "footerUpstream", "toastBox"]) {
          $(id).textContent = "";
        }
        $("appView").classList.add("hidden");
        $("loginView").classList.remove("hidden");
        $("loginError").textContent = message;
        $("passwordInput").focus();
      }

      function showApp() {
        $("loginView").classList.add("hidden");
        $("appView").classList.remove("hidden");
        const originBase = location.origin + BASE;
        $("openaiUrl").textContent = originBase + "/v1";
        $("geminiUrl").textContent = originBase;

        const now = Date.now();
        if (!$("usageToInput").value) {
          $("usageFromInput").value = toDatetimeLocalValue(now - 24 * 60 * 60 * 1000);
          $("usageToInput").value = toDatetimeLocalValue(now);
        }

        switchPage(resolveInitialPage(), false);
        startTimers();
      }

      function startTimers() {
        stopTimers();
        refreshTimer = setInterval(() => {
          if ($("autoRefreshChk").checked && !document.hidden && !pendingLoads.size) {
            refreshCurrentPage(true);
          }
        }, 10000);
        countdownTimer = setInterval(() => {
          if (document.hidden || state.page !== "pool") return;
          const now = Date.now() + state.serverTimeOffsetMs;
          $("keysTbody").querySelectorAll("[data-cooldown-until]").forEach((badge) => {
            badge.textContent = "冷却中 " + formatDuration(Number(badge.dataset.cooldownUntil) - now);
          });
        }, 1000);
      }

      function stopTimers() {
        if (refreshTimer) clearInterval(refreshTimer);
        if (countdownTimer) clearInterval(countdownTimer);
        refreshTimer = null;
        countdownTimer = null;
      }

      async function refreshCurrentPage(silent = false) {
        const tasks = [loadOverview(silent)];
        if (state.page === "keys") tasks.push(loadClientKeys(silent));
        if (state.page === "usage") tasks.push(loadUsage(silent));
        return (await Promise.all(tasks)).every(Boolean);
      }

      // =====================================================================
      // PAGE 1: API Pool Rendering
      // =====================================================================
      function statusBadge(k, now) {
        if (k.effectiveStatus === "active") {
          return '<span class="badge badge-active">可用</span>';
        }
        if (k.effectiveStatus === "disabled") {
          return '<span class="badge badge-disabled">已禁用</span>';
        }
        if (k.effectiveStatus === "invalid") {
          return '<span class="badge badge-invalid">已失效</span>';
        }
        const until = k.cooldownUntil ? Date.parse(k.cooldownUntil) : now + Number(k.cooldownRemainingMs);
        let modelNote = "";
        if (k.modelCooldowns && k.modelCooldowns.length > 0) {
          const models = k.modelCooldowns.map((m) => m.model).slice(0, 2).join(", ");
          modelNote = '<div class="sub-text">' + esc(models) + "</div>";
        }
        return '<span class="badge badge-cooldown" data-cooldown-until="' + until + '">冷却中 ' + esc(formatDuration(until - now)) + "</span>" + modelNote;
      }

      function renderKeysTable() {
        const tbody = $("keysTbody");
        const now = Date.now() + state.serverTimeOffsetMs;
        const rows = state.keys.filter((k) => state.filter === "all" || k.effectiveStatus === state.filter);

        if (rows.length === 0) {
          tbody.innerHTML = '<tr><td colspan="7" class="empty-state">当前筛选条件下没有 API Key</td></tr>';
          return;
        }

        tbody.innerHTML = rows.map((k) => {
          const rateNum = k.totalRequests > 0 ? Math.round((k.successCount / k.totalRequests) * 100) : null;
          const rate = rateNum !== null ? rateNum + "%" : "—";
          const barWidth = rateNum !== null ? rateNum : 0;
          const errHtml = k.lastErrorCode || k.lastErrorMessage
            ? '<div class="err-text" title="' + esc((k.lastErrorCode ? "[" + k.lastErrorCode + "] " : "") + (k.lastErrorMessage || "")) + '">'
              + (k.lastErrorCode ? "<b>" + esc(k.lastErrorCode) + "</b> " : "") + esc(k.lastErrorMessage || "") + "</div>"
              + '<div class="sub-text">' + esc(formatTime(k.lastErrorAt)) + "</div>"
            : '<span class="sub-text">无</span>';

          const resetBtn = (k.effectiveStatus === "cooldown" || k.effectiveStatus === "invalid")
            ? '<button type="button" class="btn-sm btn-ok" data-action="reset" data-id="' + k.id + '">恢复</button>'
            : "";

          return "<tr>"
            + '<td><div style="display:flex;align-items:center;gap:7px;"><span class="idx-chip">' + esc(pad2(k.id)) + '</span><span>' + (k.name ? '<b>' + esc(k.name) + '</b>' : '<span class="sub-text">未命名</span>') + '</span></div>'
            + '<div class="sub-text" style="margin-top:3px;">创建 ' + esc(formatTime(k.createdAt)) + "</div></td>"
            + '<td class="mono">' + esc(k.maskedKey) + "</td>"
            + "<td>" + statusBadge(k, now) + "</td>"
            + '<td><div><b>' + k.totalRequests + '</b> 次 <span class="sub-text">(' + rate + ')</span></div>'
            + '<div class="rate-bar-track"><div class="rate-bar-fill" style="width:' + barWidth + '%"></div></div>'
            + '<div class="sub-text" style="margin-top:2px;">成功 ' + k.successCount + " / 失败 " + k.failCount + "</div></td>"
            + '<td class="sub-text">' + esc(formatTime(k.lastUsedAt)) + "</td>"
            + "<td>" + errHtml + "</td>"
            + '<td><div class="actions-cell">'
            + '<button type="button" class="btn-sm" data-action="test" data-id="' + k.id + '">测活</button>'
            + resetBtn
            + '<button type="button" class="btn-sm" data-action="toggle" data-id="' + k.id + '" data-enabled="' + (k.enabled ? "1" : "0") + '">' + (k.enabled ? "禁用" : "启用") + "</button>"
            + '<button type="button" class="btn-sm" data-action="rename" data-id="' + k.id + '">备注</button>'
            + '<button type="button" class="btn-sm btn-danger" data-action="delete" data-id="' + k.id + '">删除</button>'
            + "</div></td></tr>";
        }).join("");
      }

      function renderActivityTable() {
        const tbody = $("activityTbody");
        if (!state.activity || state.activity.length === 0) {
          tbody.innerHTML = '<tr><td colspan="7" class="empty-state">暂无请求记录</td></tr>';
          return;
        }
        tbody.innerHTML = state.activity.map((a) => {
          const pending = a.status === null;
          const ok = a.status >= 200 && a.status < 300;
          const statusCls = ok ? "badge-active" : (pending || a.status === 429 ? "badge-cooldown" : "badge-invalid");
          const latencyMs = pending
            ? Math.max(0, Date.now() + state.serverTimeOffsetMs - Date.parse(a.timestamp))
            : a.latencyMs;
          const failoverBadge = a.failovers > 0
            ? ' <span class="badge badge-cooldown">切换 ×' + a.failovers + "</span>"
            : "";
          const keyText = a.keyLabel
            ? ("#" + a.keyId + (a.keyName ? " " + a.keyName : "") + " (" + a.keyLabel + ")")
            : "—";

          const hasTokens =
            a.totalTokens !== null &&
            a.totalTokens !== undefined &&
            ((a.promptTokens || 0) > 0 || (a.completionTokens || 0) > 0 || a.totalTokens > 0);
          let tokenHtml = '<span class="sub-text">—</span>';
          if (hasTokens) {
            const p = a.promptTokens || 0;
            const c = a.completionTokens || 0;
            const cached = a.cachedTokens || 0;
            const cacheRate = formatCacheRate(cached, p);
            const titleText = "输入 " + formatExactNumber(p)
              + " / 输出 " + formatExactNumber(c)
              + " / 缓存 " + formatExactNumber(cached)
              + " (" + cacheRate + ")"
              + " / 总计 " + formatExactNumber(a.totalTokens);
            const cacheSub = cached > 0
              ? '<div><span class="token-cache-chip">缓存 ' + esc(cacheRate) + "</span></div>"
              : (p > 0 ? '<div class="sub-text">缓存 0%</div>' : "");
            tokenHtml = '<div class="token-cell" title="' + esc(titleText) + '">'
              + "<div>入 <b>" + esc(formatCompactNumber(p)) + "</b> · 出 <b>" + esc(formatCompactNumber(c)) + "</b></div>"
              + cacheSub
              + "</div>";
          }

          return "<tr>"
            + '<td class="sub-text mono" style="white-space:nowrap;">' + esc(formatTime(a.timestamp)) + "</td>"
            + '<td><span class="badge badge-proto">' + esc(a.protocol) + "</span> "
            + '<span class="mono">' + esc(a.model || a.path) + "</span></td>"
            + '<td><span class="badge ' + statusCls + '">' + (pending ? "处理中" : esc(a.status)) + "</span></td>"
            + '<td class="mono" style="font-size:12px;">' + esc(keyText) + "</td>"
            + "<td>" + tokenHtml + "</td>"
            + '<td class="mono" style="font-size:12px;">' + esc(latencyMs) + "ms" + failoverBadge + "</td>"
            + '<td class="sub-text" title="' + esc(a.note || "") + '">' + esc(a.note || "—") + "</td>"
            + "</tr>";
        }).join("");
      }

      function loadOverview(silent = false) {
        return loadData("/api/overview", silent, (data) => {
          state.keys = data.keys || [];
          state.activity = data.activity || [];
          if (data.serverTime) {
            state.serverTimeOffsetMs = Date.parse(data.serverTime) - Date.now();
          }

          const s = data.summary;
          $("statTotal").textContent = s.total;
          $("statDisabledHint").textContent = "已禁用 " + s.disabled;
          $("statActive").textContent = s.active;
          $("statCooldown").textContent = s.cooldown;
          $("statInvalid").textContent = s.invalid;
          $("statRequests").textContent = s.totalRequests;
          const rate = s.totalRequests > 0 ? Math.round((s.successCount / s.totalRequests) * 100) + "%" : "—";
          $("statSuccessRate").textContent = "成功率 " + rate + "（成功 " + s.successCount + "）";
          $("statFailovers").textContent = data.totalFailovers || 0;

          $("navPoolCount").textContent = s.total;
          if (state.page !== "keys" && data.clientKeyCount != null) {
            $("navClientKeysCount").textContent = data.clientKeyCount;
          }
          $("poolStatusBadge").textContent = "可用 " + s.active + " / 总计 " + s.total;

          if (data.config) {
            $("footerUpstream").textContent = data.config.geminiApiBase;
            $("footerProxyMode").textContent = data.config.hasUpstreamProxy ? "代理出站" : "直连出站";
            const raceText = data.config.raceMaxConcurrency > 1
              ? " · 竞速 " + data.config.raceInitialConcurrency + "→" + data.config.raceMaxConcurrency
              : "";
            $("footerRetry").textContent = data.config.maxRetryKeys + " Keys" + raceText;
          }

          if (state.page === "pool") renderKeysTable();
          if (state.page === "usage") renderActivityTable();
        });
      }

      // =====================================================================
      // PAGE 2: Client Access Keys (我的密钥)
      // =====================================================================
      function renderClientKeysTable() {
        const tbody = $("clientKeysTbody");
        if (!state.clientKeys || state.clientKeys.length === 0) {
          tbody.innerHTML = '<tr><td colspan="6" class="empty-state">暂无调用密钥，请先在上方新增一条调用密钥</td></tr>';
          return;
        }

        tbody.innerHTML = state.clientKeys.map((ck, idx) => {
          const revealed = state.revealedClientKeyIds.has(ck.id);
          const displayVal = revealed ? ck.token : ck.maskedToken;
          const badge = ck.enabled
            ? '<span class="badge badge-active">已启用</span>'
            : '<span class="badge badge-disabled">已禁用</span>';

          return "<tr>"
            + '<td><div style="display:flex;align-items:center;gap:7px;"><span class="idx-chip">' + esc(pad2(idx + 1)) + '</span><span>' + (ck.name ? '<b>' + esc(ck.name) + '</b>' : '<span class="sub-text">未命名密钥</span>') + '</span></div>'
            + '<div class="sub-text" style="margin-top:3px;">创建 ' + esc(formatTime(ck.createdAt)) + "</div></td>"
            + '<td><div class="secret-cell">'
            + '<span class="secret-code ' + (revealed ? "is-revealed" : "is-masked") + '" title="' + (revealed ? "点击选中密钥" : "点击右侧眼睛图标查看真实密钥") + '">' + esc(displayVal) + "</span>"
            + '<button type="button" class="btn-icon' + (revealed ? " is-revealed" : "") + '" data-ck-action="eye" data-id="' + ck.id + '" title="' + (revealed ? "隐藏密钥" : "查看真实密钥") + '" aria-label="' + (revealed ? "隐藏密钥" : "查看真实密钥") + '">' + (revealed ? EYE_OFF_SVG : EYE_OPEN_SVG) + "</button>"
            + '<button type="button" class="btn-sm" data-ck-action="copy" data-id="' + ck.id + '">复制</button>'
            + "</div></td>"
            + "<td>" + badge + "</td>"
            + '<td class="mono"><b>' + esc(ck.totalRequests) + '</b> 次</td>'
            + '<td class="sub-text">' + esc(formatTime(ck.lastUsedAt)) + "</td>"
            + '<td><div class="actions-cell">'
            + '<button type="button" class="btn-sm" data-ck-action="toggle" data-id="' + ck.id + '" data-enabled="' + (ck.enabled ? "1" : "0") + '">' + (ck.enabled ? "禁用" : "启用") + "</button>"
            + '<button type="button" class="btn-sm" data-ck-action="rename" data-id="' + ck.id + '">备注</button>'
            + '<button type="button" class="btn-sm btn-danger" data-ck-action="delete" data-id="' + ck.id + '">删除</button>'
            + "</div></td></tr>";
        }).join("");
      }

      function loadClientKeys(silent = false) {
        if (state.page !== "keys") return loadOverview(silent);
        return loadData("/api/client-keys", silent, (data) => {
          state.clientKeys = data.keys || [];
          const existingIds = new Set(state.clientKeys.map((k) => k.id));
          for (const id of Array.from(state.revealedClientKeyIds)) {
            if (!existingIds.has(id)) state.revealedClientKeyIds.delete(id);
          }
          $("navClientKeysCount").textContent = data.total ?? state.clientKeys.length;
          $("clientKeysBadge").textContent = "已启用 " + (data.enabledCount ?? 0) + " / 总计 " + (data.total ?? 0);
          renderClientKeysTable();
        });
      }

      function generateLocalRandomKey() {
        const bytes = new Uint8Array(24);
        if (window.crypto && window.crypto.getRandomValues) {
          window.crypto.getRandomValues(bytes);
        } else {
          for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        let hex = "";
        for (let i = 0; i < bytes.length; i++) {
          hex += bytes[i].toString(16).padStart(2, "0");
        }
        return "sk-ais-" + hex;
      }

      // =====================================================================
      // PAGE 3: Usage Monitor Stacked Bar Chart (用量监控)
      // =====================================================================
      function computeNiceYAxis(maxVal) {
        if (maxVal <= 0) return { max: 4, ticks: [0, 1, 2, 3, 4] };
        const roughStep = maxVal / 4;
        const pow10 = Math.pow(10, Math.floor(Math.log10(roughStep)));
        const frac = roughStep / pow10;
        let niceFrac = 1;
        if (frac <= 1) niceFrac = 1;
        else if (frac <= 2) niceFrac = 2;
        else if (frac <= 2.5) niceFrac = 2.5;
        else if (frac <= 5) niceFrac = 5;
        else niceFrac = 10;
        const step = Math.max(1, Math.ceil(niceFrac * pow10));
        const max = Math.ceil(maxVal / step) * step;
        const ticks = [];
        for (let v = 0; v <= max; v += step) ticks.push(v);
        if (ticks[ticks.length - 1] < max) ticks.push(max);
        return { max, ticks };
      }

      function renderUsageChart() {
        const data = state.usageData;
        const wrap = $("usageChartWrap");
        const legendEl = $("usageLegend");
        const tooltip = $("chartTooltip");
        tooltip.classList.add("hidden");

        if (!data) {
          wrap.innerHTML = '<div class="empty-state">加载用量数据中...</div>';
          return;
        }

        const isTokens = state.usageMetric === "tokens";
        const buckets = data.buckets || [];
        const models = data.models || [];
        const totals = data.totals || {
          requests: 0,
          success: 0,
          fail: 0,
          failovers: 0,
          byModel: {},
          tokens: { prompt: 0, completion: 0, cached: 0, total: 0 },
          tokensByModel: {}
        };
        const tok = totals.tokens || { prompt: 0, completion: 0, cached: 0, total: 0 };
        const tokensByModel = totals.tokensByModel || {};
        const spanMs = Math.max(1, data.to - data.from);

        const rangeLabels = {
          "1h": "近 1 小时",
          "6h": "近 6 小时",
          "24h": "近 24 小时",
          "7d": "近 7 天",
          "30d": "近 30 天",
          "custom": "自定义区间"
        };
        const rText = rangeLabels[data.range] || data.range;
        const cacheRateStr = formatCacheRate(tok.cached, tok.prompt);

        $("usageChartTitle").textContent = isTokens
          ? "模型 Token 用量趋势（按时间堆叠）"
          : "模型调用次数趋势（按时间堆叠）";
        $("usageWindowMeta").textContent = isTokens
          ? "横轴：时间 · 纵轴：Token 用量"
          : "横轴：时间 · 纵轴：调用次数";
        $("usageSummaryBadge").textContent = isTokens
          ? (rText + " · " + formatCompactNumber(tok.total) + " Token" + (tok.prompt > 0 ? " · 缓存 " + cacheRateStr : ""))
          : (rText + " · " + totals.requests + " 次调用");

        const promptEl = $("usagePromptTokens");
        promptEl.textContent = formatCompactNumber(tok.prompt);
        promptEl.title = formatExactNumber(tok.prompt) + " input tokens";
        $("usageCachedHint").textContent = "含缓存命中 " + formatCompactNumber(tok.cached);
        $("usageCachedHint").title = formatExactNumber(tok.cached) + " cached tokens";

        const compEl = $("usageCompletionTokens");
        compEl.textContent = formatCompactNumber(tok.completion);
        compEl.title = formatExactNumber(tok.completion) + " output tokens";
        $("usageTotalTokensHint").textContent = "总计 " + formatCompactNumber(tok.total) + " Token";
        $("usageTotalTokensHint").title = formatExactNumber(tok.total) + " total tokens";

        $("usageCacheHitRate").textContent = cacheRateStr;
        $("usageCacheRatioHint").textContent = tok.prompt > 0
          ? (formatCompactNumber(tok.cached) + " / " + formatCompactNumber(tok.prompt))
          : "暂无输入 Token";

        $("usageTotalReq").textContent = formatCompactNumber(totals.requests);
        $("usageTotalReq").title = formatExactNumber(totals.requests) + " 次调用（成功 " + totals.success + " / 失败 " + totals.fail + "）";
        const rateText = totals.requests > 0 ? Math.round((totals.success / totals.requests) * 100) + "%" : "—";
        $("usageSuccessRate").textContent = "成功率 " + rateText + " · 切换 " + totals.failovers + " 次";

        if (state.focusedModel && !models.includes(state.focusedModel)) {
          state.focusedModel = null;
        }

        const colorMap = new Map();
        models.forEach((m, i) => colorMap.set(m, getModelColor(m, i)));

        const getBucketModelValue = (b, m) => {
          if (isTokens) {
            return (b.tokensByModel && b.tokensByModel[m] && b.tokensByModel[m].total) || 0;
          }
          return (b.byModel && b.byModel[m]) || 0;
        };
        const getBucketTotalValue = (b) => {
          if (state.focusedModel) return getBucketModelValue(b, state.focusedModel);
          if (isTokens) return (b.tokens && b.tokens.total) || 0;
          return b.total || 0;
        };

        // Compute Y max
        let maxBucket = 0;
        for (const b of buckets) {
          const val = getBucketTotalValue(b);
          if (val > maxBucket) maxBucket = val;
        }
        const yAxis = computeNiceYAxis(maxBucket);

        const svgW = Math.max(660, Math.min(1180, buckets.length * 36 + 128));
        const svgH = 310;
        const padL = 62;
        const padR = 20;
        const padT = 24;
        const padB = 46;
        const plotW = svgW - padL - padR;
        const plotH = svgH - padT - padB;

        const n = Math.max(1, buckets.length);
        const slotW = plotW / n;
        const barW = Math.max(8, Math.min(34, slotW * 0.62));
        const labelEvery = n <= 12 ? 1 : (n <= 24 ? 2 : Math.ceil(n / 10));

        let svg = '<svg class="chart-svg" viewBox="0 0 ' + svgW + " " + svgH + '" preserveAspectRatio="xMidYMid meet">';

        // Y-axis title
        svg += '<text x="' + (padL - 8) + '" y="13" text-anchor="end" font-size="10.5" font-family="var(--mono)" font-weight="700" fill="#76708c">' + (isTokens ? "Token" : "调用次数") + "</text>";

        // Horizontal gridlines & Y ticks
        for (const tick of yAxis.ticks) {
          const y = padT + plotH - (tick / yAxis.max) * plotH;
          const tickText = isTokens ? formatCompactNumber(tick) : String(tick);
          svg += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (svgW - padR) + '" y2="' + y.toFixed(1) + '" stroke="' + (tick === 0 ? "#181524" : "#e2dce9") + '" stroke-width="' + (tick === 0 ? "1.5" : "1") + '"' + (tick === 0 ? "" : ' stroke-dasharray="3 3"') + " />";
          svg += '<text x="' + (padL - 10) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" font-size="11" font-family="var(--mono)" fill="#76708c">' + esc(tickText) + "</text>";
        }

        // Stacked bars per time bucket
        for (let i = 0; i < buckets.length; i++) {
          const b = buckets[i];
          const cx = padL + slotW * i + slotW / 2;
          const bx = cx - barW / 2;

          // Hover column backdrop
          svg += '<rect class="bar-col-bg" data-idx="' + i + '" x="' + (padL + slotW * i).toFixed(1) + '" y="' + padT + '" width="' + slotW.toFixed(1) + '" height="' + plotH + '" fill="transparent" />';

          let yCursor = padT + plotH;
          const drawModels = state.focusedModel ? [state.focusedModel] : models;

          // Stack models bottom-to-top
          const activeSegs = [];
          for (const m of drawModels) {
            const val = getBucketModelValue(b, m);
            if (val > 0) activeSegs.push({ model: m, val });
          }

          for (let sIdx = 0; sIdx < activeSegs.length; sIdx++) {
            const seg = activeSegs[sIdx];
            const segH = (seg.val / yAxis.max) * plotH;
            const rectH = Math.max(2, segH);
            const yTop = Math.max(padT, yCursor - rectH);
            const actualH = Math.max(1, yCursor - yTop);
            const color = colorMap.get(seg.model) || "#8e4dff";
            const isTop = sIdx === activeSegs.length - 1;
            const strokeColor = color === "#a8e619" ? "#181524" : "#ffffff";
            svg += '<rect x="' + bx.toFixed(1) + '" y="' + yTop.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + actualH.toFixed(1) + '" rx="' + (isTop ? "2" : "0") + '" fill="' + color + '" stroke="' + strokeColor + '" stroke-width="0.9" />';
            yCursor = yTop;
          }

          // Top total number label for non-zero bars when enough room
          const barTotal = getBucketTotalValue(b);
          if (barTotal > 0 && n <= 24) {
            const barLabel = isTokens ? formatCompactNumber(barTotal) : String(barTotal);
            svg += '<text x="' + cx.toFixed(1) + '" y="' + Math.max(padT - 4, yCursor - 5).toFixed(1) + '" text-anchor="middle" font-size="10" font-family="var(--mono)" font-weight="700" fill="#181524">' + esc(barLabel) + "</text>";
          }

          // X-axis tick label
          if (i % labelEvery === 0 || i === buckets.length - 1) {
            const xLabel = formatBucketAxisLabel(b.start, data.bucketMs, spanMs);
            svg += '<line x1="' + cx.toFixed(1) + '" y1="' + (padT + plotH) + '" x2="' + cx.toFixed(1) + '" y2="' + (padT + plotH + 4) + '" stroke="#181524" stroke-width="1" />';
            svg += '<text x="' + cx.toFixed(1) + '" y="' + (padT + plotH + 19) + '" text-anchor="middle" font-size="10.5" font-family="var(--mono)" fill="#5c5770">' + esc(xLabel) + "</text>";
          }

          // Transparent full-height hit target for crisp hover
          svg += '<rect class="bar-hit" data-idx="' + i + '" x="' + (padL + slotW * i).toFixed(1) + '" y="' + padT + '" width="' + slotW.toFixed(1) + '" height="' + (plotH + 24) + '" fill="transparent" style="cursor:pointer;" />';
        }

        // Empty hint overlay inside chart
        const isEmpty = isTokens ? tok.total === 0 : totals.requests === 0;
        if (isEmpty) {
          const emptyMsg = isTokens
            ? (totals.requests > 0 ? "该时段仅有历史调用次数，尚无 Token 统计" : "该时间范围内暂无 Token 用量记录")
            : "该时间范围内暂无模型调用记录";
          svg += '<rect x="' + (padL + plotW / 2 - 190) + '" y="' + (padT + plotH / 2 - 22) + '" width="380" height="44" rx="4" fill="#ffffff" stroke="#dfd9ec" />';
          svg += '<text x="' + (padL + plotW / 2) + '" y="' + (padT + plotH / 2 + 5) + '" text-anchor="middle" font-size="13" font-weight="600" fill="#76708c">' + esc(emptyMsg) + "</text>";
        }

        svg += "</svg>";
        wrap.innerHTML = svg;

        // Bind hover tooltip on hit rects
        const stage = $("chartStage");
        wrap.querySelectorAll(".bar-hit").forEach((hit) => {
          hit.addEventListener("mouseenter", (e) => {
            const idx = Number(hit.dataset.idx);
            const b = buckets[idx];
            if (!b) return;
            const bg = wrap.querySelector('.bar-col-bg[data-idx="' + idx + '"]');
            if (bg) bg.setAttribute("fill", "rgba(142, 77, 255, 0.08)");
            showChartTooltip(e, stage, b, data.bucketMs, models, colorMap);
          });
          hit.addEventListener("mousemove", (e) => {
            positionChartTooltip(e, stage);
          });
          hit.addEventListener("mouseleave", () => {
            const idx = Number(hit.dataset.idx);
            const bg = wrap.querySelector('.bar-col-bg[data-idx="' + idx + '"]');
            if (bg) bg.setAttribute("fill", "transparent");
            tooltip.classList.add("hidden");
          });
        });

        // Render bottom model color legend
        if (models.length === 0) {
          legendEl.innerHTML = '<span class="legend-title">模型颜色说明：</span><span class="sub-text">暂无模型调用数据（发起 API 调用后自动统计）</span>';
        } else {
          const sortedModels = isTokens
            ? models.slice().sort((a, b) => {
                const diff = ((tokensByModel[b] && tokensByModel[b].total) || 0) - ((tokensByModel[a] && tokensByModel[a].total) || 0);
                return diff !== 0 ? diff : a.localeCompare(b);
              })
            : models;

          const itemsHtml = sortedModels.map((m) => {
            const c = colorMap.get(m);
            const cls = state.focusedModel === m ? " active-focus" : (state.focusedModel ? " dimmed" : "");
            if (isTokens) {
              const mTok = tokensByModel[m] || { prompt: 0, completion: 0, cached: 0, total: 0 };
              const pct = tok.total > 0 ? Math.round((mTok.total / tok.total) * 100) : 0;
              const titleText = m + "：输入 " + formatExactNumber(mTok.prompt)
                + " / 输出 " + formatExactNumber(mTok.completion)
                + " / 缓存命中率 " + formatCacheRate(mTok.cached, mTok.prompt)
                + "（点击聚焦/取消聚焦）";
              return '<button type="button" class="legend-item' + cls + '" data-legend-model="' + esc(m) + '" title="' + esc(titleText) + '">'
                + '<span class="legend-swatch" style="background:' + c + '"></span>'
                + '<span class="mono">' + esc(m) + "</span>"
                + '<span class="legend-count">' + esc(formatCompactNumber(mTok.total)) + " (" + pct + "%)</span>"
                + "</button>";
            }
            const cnt = totals.byModel[m] || 0;
            const pct = totals.requests > 0 ? Math.round((cnt / totals.requests) * 100) : 0;
            return '<button type="button" class="legend-item' + cls + '" data-legend-model="' + esc(m) + '" title="点击聚焦/取消聚焦该模型">'
              + '<span class="legend-swatch" style="background:' + c + '"></span>'
              + '<span class="mono">' + esc(m) + "</span>"
              + '<span class="legend-count">' + cnt + " 次 (" + pct + "%)</span>"
              + "</button>";
          }).join("");
          legendEl.innerHTML = '<span class="legend-title">模型颜色说明：</span>' + itemsHtml;
        }
      }

      function showChartTooltip(evt, stage, bucket, bucketMs, models, colorMap) {
        const tt = $("chartTooltip");
        const isTokens = state.usageMetric === "tokens";
        const timeStr = formatBucketRangeLabel(bucket.start, bucket.end, bucketMs);
        const bTok = bucket.tokens || { prompt: 0, completion: 0, cached: 0, total: 0 };

        if (isTokens) {
          let rowsHtml = "";
          const ordered = models.slice().sort((a, b) => {
            const diff = ((bucket.tokensByModel && bucket.tokensByModel[b]?.total) || 0) - ((bucket.tokensByModel && bucket.tokensByModel[a]?.total) || 0);
            return diff !== 0 ? diff : a.localeCompare(b);
          });
          for (const m of ordered) {
            const mt = bucket.tokensByModel && bucket.tokensByModel[m];
            if (!mt || mt.total <= 0) continue;
            const color = colorMap.get(m) || "#8e4dff";
            rowsHtml += '<div class="tt-row">'
              + '<span class="tt-model"><span class="tt-dot" style="background:' + color + '"></span>' + esc(m) + "</span>"
              + '<span class="tt-count">' + esc(formatCompactNumber(mt.total)) + "</span>"
              + "</div>"
              + '<div class="tt-row-detail">入 ' + esc(formatCompactNumber(mt.prompt))
              + " / 出 " + esc(formatCompactNumber(mt.completion))
              + " · 缓存 " + esc(formatCacheRate(mt.cached, mt.prompt)) + "</div>";
          }
          if (!rowsHtml) {
            rowsHtml = '<div class="sub-text" style="color:#a9a1c4;">该时段无 Token 记录</div>';
          }
          tt.innerHTML = '<div class="tt-time">' + esc(timeStr) + "</div>"
            + '<div class="tt-total"><span>总 Token</span><span class="mono">' + esc(formatExactNumber(bTok.total)) + "</span></div>"
            + '<div class="tt-sub">入 ' + esc(formatCompactNumber(bTok.prompt))
            + " · 出 " + esc(formatCompactNumber(bTok.completion))
            + " · 缓存 " + esc(formatCacheRate(bTok.cached, bTok.prompt)) + "</div>"
            + rowsHtml;
        } else {
          let rowsHtml = "";
          for (const m of models) {
            const cnt = bucket.byModel[m] || 0;
            if (cnt <= 0) continue;
            const color = colorMap.get(m) || "#8e4dff";
            rowsHtml += '<div class="tt-row">'
              + '<span class="tt-model"><span class="tt-dot" style="background:' + color + '"></span>' + esc(m) + "</span>"
              + '<span class="tt-count">' + cnt + "</span>"
              + "</div>";
          }
          if (!rowsHtml) {
            rowsHtml = '<div class="sub-text" style="color:#a9a1c4;">该时段无调用</div>';
          }
          const tokenNote = bTok.total > 0
            ? '<div class="tt-sub">Token ' + esc(formatCompactNumber(bTok.total))
              + "（入 " + esc(formatCompactNumber(bTok.prompt))
              + " / 出 " + esc(formatCompactNumber(bTok.completion))
              + " · 缓存 " + esc(formatCacheRate(bTok.cached, bTok.prompt)) + "）</div>"
            : "";
          tt.innerHTML = '<div class="tt-time">' + esc(timeStr) + "</div>"
            + '<div class="tt-total"><span>总调用次数</span><span class="mono">' + bucket.total + "</span></div>"
            + tokenNote
            + rowsHtml;
        }

        tt.classList.remove("hidden");
        positionChartTooltip(evt, stage);
      }

      function positionChartTooltip(evt, stage) {
        const tt = $("chartTooltip");
        const rect = stage.getBoundingClientRect();
        const ttW = tt.offsetWidth || 210;
        const ttH = tt.offsetHeight || 100;
        let left = evt.clientX - rect.left + 14;
        let top = evt.clientY - rect.top - 16;
        if (left + ttW > rect.width - 8) left = Math.max(8, evt.clientX - rect.left - ttW - 14);
        if (top + ttH > rect.height - 8) top = Math.max(8, rect.height - ttH - 8);
        if (top < 8) top = 8;
        tt.style.left = left + "px";
        tt.style.top = top + "px";
      }

      function loadUsage(silent = false) {
        const tz = new Date().getTimezoneOffset();
        let qs = "?range=" + encodeURIComponent(state.usageRange) + "&tzOffsetMin=" + encodeURIComponent(String(tz));
        if (state.usageRange === "custom" && state.usageCustomFrom && state.usageCustomTo) {
          qs += "&from=" + encodeURIComponent(String(state.usageCustomFrom)) + "&to=" + encodeURIComponent(String(state.usageCustomTo));
        }
        return loadData("/api/usage" + qs, silent, (data) => {
          state.usageData = data;
          renderUsageChart();
        });
      }

      // =====================================================================
      // Event Bindings
      // =====================================================================
      $("mainNavTabs").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-page]");
        if (!btn) return;
        switchPage(btn.dataset.page, true);
      });

      window.addEventListener("hashchange", () => {
        if (!$("appView").classList.contains("hidden")) {
          switchPage(resolveInitialPage(), false);
        }
      });

      // Login
      $("loginForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = $("loginBtn");
        const errEl = $("loginError");
        errEl.textContent = "";
        btn.disabled = true;
        try {
          await apiFetch("/admin/login", {
            method: "POST",
            body: JSON.stringify({ password: $("passwordInput").value }),
          });
          $("passwordInput").value = "";
          showApp();
          toast("登录成功", "ok");
        } catch (err) {
          errEl.textContent = err.message;
        } finally {
          btn.disabled = false;
        }
      });

      $("logoutBtn").addEventListener("click", async () => {
        const btn = $("logoutBtn");
        btn.disabled = true;
        try {
          const result = await apiFetch("/admin/logout", { method: "POST" });
          if (!result.success) throw new Error("服务器未确认退出");
          showLogin();
          toast("已退出登录");
        } catch (err) {
          toast("未能确认退出，请重试。" + err.message, "err");
        } finally {
          btn.disabled = false;
        }
      });

      $("refreshBtn").addEventListener("click", async () => {
        if (await refreshCurrentPage()) toast("数据已刷新", "ok");
      });

      // Generic copy buttons (URLs)
      document.addEventListener("click", async (e) => {
        const copyBtn = e.target.closest("[data-copy-target]");
        if (!copyBtn) return;
        const text = $(copyBtn.dataset.copyTarget)?.textContent || "";
        try {
          await navigator.clipboard.writeText(text);
          toast("已复制: " + text, "ok");
        } catch {
          toast("复制失败，请手动选中复制", "warn");
        }
      });

      // API Pool: Single / Batch tabs
      document.querySelectorAll("[data-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
          document.querySelectorAll("[data-tab]").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          const isSingle = btn.dataset.tab === "single";
          $("singleAddForm").classList.toggle("hidden", !isSingle);
          $("batchAddForm").classList.toggle("hidden", isSingle);
        });
      });

      // API Pool: Single add
      $("singleAddForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = $("singleAddBtn");
        btn.disabled = true;
        try {
          const res = await apiFetch("/api/keys", {
            method: "POST",
            body: JSON.stringify({
              apiKey: $("singleKeyInput").value,
              name: $("singleNameInput").value,
            }),
          });
          $("singleKeyInput").value = "";
          $("singleNameInput").value = "";
          if (res.warning) toast(res.warning, "warn");
          toast(res.created ? "已添加新 Key" : "已更新并重新激活该 Key", "ok");
          await loadOverview(true);
        } catch (err) {
          toast(err.message, "err");
        } finally {
          btn.disabled = false;
        }
      });

      // API Pool: Batch add
      $("batchAddForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const text = $("batchKeysInput").value.trim();
        if (!text) return;
        const btn = $("batchAddBtn");
        btn.disabled = true;
        try {
          const res = await apiFetch("/api/keys", {
            method: "POST",
            body: JSON.stringify({ text }),
          });
          const input = $("batchKeysInput");
          if (input.value.trim() === text) {
            if (!res.failed.length) {
              input.value = "";
            } else {
              const lines = text.split(/\\r?\\n/).filter((line) => line.trim() && !line.trim().startsWith("#"));
              const failedLines = res.failed.map((item) => lines[item.itemIndex]);
              // A comma-separated line may represent several keys. Keep the original if ambiguous.
              if (lines.length === res.added + res.updated + res.failed.length && failedLines.every(Boolean)) {
                input.value = failedLines.join("\\n");
              }
            }
          }
          const firstFail = res.failed && res.failed[0] && res.failed[0].reason ? "（" + res.failed[0].reason + "）" : "";
          const msg = "新增 " + res.added + " 条，更新 " + res.updated + " 条" + (res.failed.length ? "，失败 " + res.failed.length + " 条" + firstFail : "");
          toast(msg, res.failed.length ? "warn" : "ok");
          await loadOverview(true);
        } catch (err) {
          toast(err.message, "err");
        } finally {
          btn.disabled = false;
        }
      });

      // API Pool: Filters
      $("filterBar").addEventListener("click", (e) => {
        const pill = e.target.closest("[data-filter]");
        if (!pill) return;
        document.querySelectorAll("#filterBar .pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.filter = pill.dataset.filter;
        renderKeysTable();
      });

      // API Pool: Bulk actions
      $("testAllBtn").addEventListener("click", async () => {
        const btn = $("testAllBtn");
        btn.disabled = true;
        btn.textContent = "测活中...";
        try {
          const res = await apiFetch("/api/keys/test-all", { method: "POST" });
          toast("测活完成：正常 " + res.okCount + " 条，异常 " + res.failCount + " 条", res.failCount ? "warn" : "ok");
          await loadOverview(true);
        } catch (err) {
          toast(err.message, "err");
        } finally {
          btn.disabled = false;
          btn.textContent = "批量测活";
        }
      });

      $("resetAllBtn").addEventListener("click", async () => {
        try {
          const res = await apiFetch("/api/keys/reset-all", { method: "POST" });
          toast("已恢复 " + res.resetCount + " 条 Key 状态", "ok");
          await loadOverview(true);
        } catch (err) {
          toast(err.message, "err");
        }
      });

      $("deleteInvalidBtn").addEventListener("click", async () => {
        if (!confirm("确定要删除所有标记为「已失效」的 API Key 吗？")) return;
        try {
          const res = await apiFetch("/api/keys/invalid", { method: "DELETE" });
          toast("已清理 " + res.deleted + " 条失效 Key", "ok");
          await loadOverview(true);
        } catch (err) {
          toast(err.message, "err");
        }
      });

      // API Pool: Row actions
      $("keysTbody").addEventListener("click", async (e) => {
        const btn = e.target.closest("[data-action]");
        if (!btn) return;
        const action = btn.dataset.action;
        const id = Number(btn.dataset.id);
        const targetKey = state.keys.find((k) => k.id === id);

        if (action === "test") {
          btn.disabled = true;
          btn.textContent = "测试中";
          try {
            const res = await apiFetch("/api/keys/" + id + "/test", { method: "POST" });
            toast("#" + id + " " + (res.ok ? "正常 (" + res.latencyMs + "ms)" : res.message), res.ok ? "ok" : "err");
            await loadOverview(true);
          } catch (err) {
            toast(err.message, "err");
            btn.disabled = false;
            btn.textContent = "测活";
          }
          return;
        }

        if (action === "reset") {
          try {
            await apiFetch("/api/keys/" + id + "/reset", { method: "POST" });
            toast("已恢复 #" + id, "ok");
            await loadOverview(true);
          } catch (err) {
            toast(err.message, "err");
          }
          return;
        }

        if (action === "toggle") {
          const currentlyEnabled = btn.dataset.enabled === "1";
          try {
            await apiFetch("/api/keys/" + id, {
              method: "PATCH",
              body: JSON.stringify({ enabled: !currentlyEnabled }),
            });
            toast("#" + id + (currentlyEnabled ? " 已禁用" : " 已启用"), "ok");
            await loadOverview(true);
          } catch (err) {
            toast(err.message, "err");
          }
          return;
        }

        if (action === "rename") {
          const nextName = prompt("请输入新的备注名称（留空则清除备注）:", targetKey ? targetKey.name : "");
          if (nextName === null) return;
          try {
            await apiFetch("/api/keys/" + id, {
              method: "PATCH",
              body: JSON.stringify({ name: nextName }),
            });
            toast("备注已更新", "ok");
            await loadOverview(true);
          } catch (err) {
            toast(err.message, "err");
          }
          return;
        }

        if (action === "delete") {
          if (!confirm("确定删除 #" + id + (targetKey ? " (" + targetKey.maskedKey + ")" : "") + " 吗？")) return;
          try {
            await apiFetch("/api/keys/" + id, { method: "DELETE" });
            toast("已删除 #" + id, "ok");
            await loadOverview(true);
          } catch (err) {
            toast(err.message, "err");
          }
        }
      });

      // Client Keys: Generate random key preview
      $("genClientKeyBtn").addEventListener("click", () => {
        $("clientKeyTokenInput").value = generateLocalRandomKey();
        $("clientKeyTokenInput").focus();
      });

      // Client Keys: Create
      $("addClientKeyForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const btn = $("addClientKeyBtn");
        btn.disabled = true;
        try {
          const res = await apiFetch("/api/client-keys", {
            method: "POST",
            body: JSON.stringify({
              name: $("clientKeyNameInput").value,
              token: $("clientKeyTokenInput").value,
            }),
          });
          $("clientKeyNameInput").value = "";
          $("clientKeyTokenInput").value = "";
          toast("已创建新调用密钥，点击眼睛图标可查看真实内容", "ok");
          await loadClientKeys(true);
        } catch (err) {
          toast(err.message, "err");
        } finally {
          btn.disabled = false;
        }
      });

      // Client Keys: Row actions (eye toggle, copy, enable/disable, rename, delete)
      $("clientKeysTbody").addEventListener("click", async (e) => {
        const btn = e.target.closest("[data-ck-action]");
        if (!btn) return;
        const action = btn.dataset.ckAction;
        const id = Number(btn.dataset.id);
        const ck = state.clientKeys.find((k) => k.id === id);
        if (!ck) return;

        if (action === "eye") {
          if (state.revealedClientKeyIds.has(id)) {
            state.revealedClientKeyIds.delete(id);
          } else {
            state.revealedClientKeyIds.add(id);
          }
          renderClientKeysTable();
          return;
        }

        if (action === "copy") {
          try {
            await navigator.clipboard.writeText(ck.token);
            toast("已复制密钥（" + (ck.name || ("#" + id)) + "）", "ok");
          } catch {
            toast("复制失败，请先点击小眼睛展开后手动复制", "warn");
          }
          return;
        }

        if (action === "toggle") {
          const currentlyEnabled = btn.dataset.enabled === "1";
          try {
            await apiFetch("/api/client-keys/" + id, {
              method: "PATCH",
              body: JSON.stringify({ enabled: !currentlyEnabled }),
            });
            toast((ck.name || ("#" + id)) + (currentlyEnabled ? " 已禁用" : " 已启用"), "ok");
            await loadClientKeys(true);
          } catch (err) {
            toast(err.message, "err");
          }
          return;
        }

        if (action === "rename") {
          const nextName = prompt("请输入新的密钥备注名称:", ck.name || "");
          if (nextName === null) return;
          try {
            await apiFetch("/api/client-keys/" + id, {
              method: "PATCH",
              body: JSON.stringify({ name: nextName }),
            });
            toast("密钥备注已更新", "ok");
            await loadClientKeys(true);
          } catch (err) {
            toast(err.message, "err");
          }
          return;
        }

        if (action === "delete") {
          if (!confirm("确定删除调用密钥「" + (ck.name || ("#" + id)) + "」吗？删除后使用该密钥的客户端将立即失去访问权限。")) return;
          try {
            await apiFetch("/api/client-keys/" + id, { method: "DELETE" });
            state.revealedClientKeyIds.delete(id);
            toast("已删除调用密钥", "ok");
            await loadClientKeys(true);
          } catch (err) {
            toast(err.message, "err");
          }
        }
      });

      // Usage Monitor: Metric toggle (Token 用量 / 调用次数)
      $("usageMetricTabs").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-usage-metric]");
        if (!btn) return;
        const metric = btn.dataset.usageMetric === "requests" ? "requests" : "tokens";
        if (state.usageMetric === metric) return;
        state.usageMetric = metric;
        document.querySelectorAll("#usageMetricTabs [data-usage-metric]").forEach((b) => {
          const active = b.dataset.usageMetric === metric;
          b.classList.toggle("active", active);
          b.setAttribute("aria-pressed", active ? "true" : "false");
        });
        renderUsageChart();
      });

      // Usage Monitor: Preset range buttons
      $("usageRangeBtns").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-range]");
        if (!btn) return;
        document.querySelectorAll("#usageRangeBtns .range-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.usageRange = btn.dataset.range;
        state.focusedModel = null;
        loadUsage(false);
      });

      // Usage Monitor: Custom time range form
      $("customRangeForm").addEventListener("submit", (e) => {
        e.preventDefault();
        const fromVal = $("usageFromInput").value;
        const toVal = $("usageToInput").value;
        if (!fromVal || !toVal) {
          toast("请选择完整的开始和结束时间", "warn");
          return;
        }
        const fromMs = Date.parse(fromVal);
        const toMs = Date.parse(toVal);
        if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
          toast("结束时间必须晚于开始时间", "err");
          return;
        }
        document.querySelectorAll("#usageRangeBtns .range-btn").forEach((b) => b.classList.remove("active"));
        state.usageRange = "custom";
        state.usageCustomFrom = fromMs;
        state.usageCustomTo = toMs;
        state.focusedModel = null;
        loadUsage(false);
      });

      // Usage Monitor: Legend click focus toggle
      $("usageLegend").addEventListener("click", (e) => {
        const item = e.target.closest("[data-legend-model]");
        if (!item) return;
        const m = item.dataset.legendModel;
        state.focusedModel = state.focusedModel === m ? null : m;
        renderUsageChart();
      });

      // Activity log clear
      $("clearLogBtn").addEventListener("click", async () => {
        try {
          await apiFetch("/api/activity", { method: "DELETE" });
          await loadOverview(true);
          toast("已清空日志");
        } catch (err) {
          toast(err.message, "err");
        }
      });

      // Boot
      (async () => {
        try {
          const sess = await apiFetch("/admin/session");
          if (sess.authenticated) {
            showApp();
          } else {
            showLogin();
          }
        } catch {
          showLogin();
        }
      })();
    })();
  </script>
</body>
</html>`;
}
