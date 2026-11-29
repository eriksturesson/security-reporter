import { ValidationReport, CheckResult } from "../interfaces/Types";
import * as fs from "fs";
import * as path from "path";

/**
 * FIX #9: HTML escape function to prevent XSS
 * FIXED: Cross-Site Scripting vulnerability in HTML reports
 */
const escapeHtml = (unsafe: string): string => {
  if (typeof unsafe !== "string") {
    return String(unsafe);
  }

  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
};

/**
 * Generate beautiful HTML report with security headers
 * FIX #16: Added CSP and other security headers
 */
export const reportToHtml = (report: ValidationReport): string => {
  const criticalChecks = report.checks.filter((c) => c.severity === "critical" && c.status === "fail");
  const errorChecks = report.checks.filter((c) => c.severity !== "critical" && c.status === "fail");
  const warningChecks = report.checks.filter((c) => c.status === "warn");
  const passedChecks = report.checks.filter((c) => c.status === "pass");
  const skippedChecks = report.checks.filter((c) => c.status === "skip");

  const overallColor =
    report.overallStatus === "pass" ? "#10b981" : report.overallStatus === "warn" ? "#f59e0b" : report.overallStatus === "skip" ? "#9ca3af" : "#ef4444";

  // Prioritize actual failed checks, then warnings. No invented risk score.
  const priority = (c: CheckResult): number =>
    c.status === "fail" ? (c.severity === "critical" ? 0 : 1) : 2;
  const actions = report.checks.filter(c => c.status === "fail" || c.status === "warn")
    .sort((a, b) => priority(a) - priority(b));
  const scope = report.summary.total > 0
    ? `${report.summary.total - report.summary.skipped} of ${report.summary.total} checks returned a non-skipped result; ${report.summary.skipped} skipped.`
    : "No checks were reported.";
  const conclusion = report.summary.total === 0 || report.summary.total === report.summary.skipped
    ? "Not assessed — no completed checks."
    : report.summary.failed > 0 ? "Action required — failed checks need investigation."
    : report.summary.warnings > 0 ? "Review recommended — warnings or incomplete checks need follow-up."
    : "No issues reported by completed checks.";
  const actionCards = actions.slice(0, 5).map((check, index) => `
      <article class="action">
        <div class="action-heading"><span class="action-number">${index + 1}</span>
        <div><strong>${escapeHtml(check.name)}</strong><p class="action-priority">${check.status === "fail" ? "Investigate first" : "Review"} · ${escapeHtml(check.severity)}${check.category === "hardening" ? " · Hardening recommendation" : ""}</p></div></div>
        <p><strong>Finding:</strong> ${escapeHtml(check.message)}</p>
        ${check.impact ? `<p><strong>Why it matters:</strong> ${escapeHtml(check.impact)}</p>` : ""}
        <p><strong>Next step:</strong> ${escapeHtml(check.suggestions?.[0] || "Review the detailed result with the system owner before deciding on a change.")}</p>
        <p class="verification"><strong>Verify:</strong> ${escapeHtml(check.verification || "Confirm the change in the affected environment and repeat the relevant check.")}</p>
        ${check.evidence ? `<p class="scope-note"><strong>Evidence:</strong> ${escapeHtml(check.evidence)}</p>` : ""}
      </article>`).join("");
  const groupRows = report.groups?.map(group => `<tr><th scope="row">${escapeHtml(({ security: "Security & CI", quality: "Code & dependencies", docker: "Container & hardening", tests: "Tests" })[group.name] || group.name)}</th><td>${group.passed}</td><td>${group.warnings}</td><td>${group.failed}</td><td>${group.skipped}</td></tr>`).join("") || "";
  const executive = `
    <section class="executive" aria-labelledby="management-heading">
      <h2 id="management-heading">Management summary</h2>
      <p class="conclusion">${escapeHtml(conclusion)}</p>
      <p>${escapeHtml(scope)}</p>
      <p class="scope-note">This is a report of the selected checks, not a security certification or verification of live deployment. Skipped checks were not assessed; warnings can include checks that could not complete.</p>
      ${groupRows ? `<h3>Checks by area</h3><table class="scope-table"><thead><tr><th scope="col">Area</th><th scope="col">Passed</th><th scope="col">Warnings</th><th scope="col">Failed</th><th scope="col">Skipped</th></tr></thead><tbody>${groupRows}</tbody></table><p class="scope-note">Counts describe check results, not severity scores or complete coverage of an area.</p>` : ""}
      <h3>Priority actions</h3>
      ${actions.length ? actionCards : '<p>No failed or warning checks to prioritize. Review scope before drawing conclusions.</p>'}
      ${actions.length > 5 ? '<p class="scope-note">Showing the first 5 of ' + actions.length + ' findings. See detailed results below for the rest.</p>' : ''}
    </section>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:;">
    <meta http-equiv="X-Content-Type-Options" content="nosniff">
    <meta http-equiv="X-Frame-Options" content="DENY">
    <meta name="referrer" content="no-referrer">
    <title>Security Report - ${escapeHtml(new Date(report.timestamp).toLocaleDateString())}</title>
    <style>
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }
        
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
            line-height: 1.6;
            color: #1f2937;
            background: #f9fafb;
            padding: 2rem;
        }
        
        .container {
            max-width: 1200px;
            margin: 0 auto;
            background: white;
            border-radius: 12px;
            box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
            overflow: hidden;
        }
        
        header {
            background: #17324d;
            color: white;
            padding: 1.75rem 2rem;
        }
        
        h1 {
            font-size: 2rem;
            margin-bottom: 0.5rem;
            display: flex;
            align-items: center;
            gap: 1rem;
        }
        
        .subtitle {
            font-size: 1.1rem;
            opacity: 0.9;
        }
        
        .meta {
            display: flex;
            gap: 2rem;
            margin-top: 1.5rem;
            flex-wrap: wrap;
        }
        
        .meta-item {
            display: flex;
            align-items: center;
            gap: 0.5rem;
        }
        
        .summary {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(116px, 1fr));
            gap: 0.75rem;
            padding: 1.25rem 2rem;
            background: #f9fafb;
        }
        
        .summary-card {
            background: white;
            padding: 0.85rem;
            border-radius: 6px;
            box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
            border-left: 4px solid #e5e7eb;
        }
        
        .summary-card.critical { border-left-color: #ef4444; }
        .summary-card.warning { border-left-color: #f59e0b; }
        .summary-card.success { border-left-color: #10b981; }
        .summary-card.info { border-left-color: #3b82f6; }
        .summary-card.skipped { border-left-color: #9ca3af; }
        
        .summary-card-title {
            font-size: 0.875rem;
            color: #6b7280;
            margin-bottom: 0.5rem;
            text-transform: uppercase;
            letter-spacing: 0.05em;
        }
        
        .summary-card-value {
            font-size: 2rem;
            font-weight: 700;
            color: #1f2937;
        }
        
        .overall-status {
            padding: 2rem;
            text-align: center;
            background: white;
            border-top: 1px solid #e5e7eb;
        }
        
        .overall-status h2 {
            font-size: 1.5rem;
            margin-bottom: 1rem;
            color: ${overallColor};
        }
        
        .checks-section {
            padding: 2rem;
        }
        
        .checks-group {
            margin-bottom: 3rem;
        }
        
        .checks-group h3 {
            font-size: 1.5rem;
            margin-bottom: 1.5rem;
            display: flex;
            align-items: center;
            gap: 0.5rem;
        }
        
        .check-card {
            background: white;
            border: 1px solid #e5e7eb;
            border-radius: 8px;
            padding: 1.5rem;
            margin-bottom: 1rem;
            border-left: 4px solid #e5e7eb;
        }
        
        .check-card.critical { border-left-color: #ef4444; background: #fef2f2; }
        .check-card.error { border-left-color: #f97316; background: #fff7ed; }
        .check-card.warning { border-left-color: #f59e0b; background: #fffbeb; }
        .check-card.pass { border-left-color: #10b981; background: #f0fdf4; }
        .check-card.skipped { border-left-color: #9ca3af; background: #f8fafc; }
        
        .check-header {
            display: flex;
            justify-content: space-between;
            align-items: start;
            margin-bottom: 1rem;
        }
        
        .check-name {
            font-size: 1.125rem;
            font-weight: 600;
            color: #1f2937;
        }
        
        .badge {
            display: inline-block;
            padding: 0.25rem 0.75rem;
            border-radius: 9999px;
            font-size: 0.75rem;
            font-weight: 600;
            text-transform: uppercase;
        }
        
        .badge.critical { background: #fee2e2; color: #991b1b; }
        .badge.error { background: #ffedd5; color: #9a3412; }
        .badge.warning { background: #fef3c7; color: #92400e; }
        .badge.info { background: #dbeafe; color: #1e40af; }
        .badge.skipped { background: #eef2f7; color: #374151; }
        
        .check-message {
            color: #4b5563;
            margin-bottom: 1rem;
        }
        
        .check-details {
            background: rgba(255, 255, 255, 0.5);
            padding: 1rem;
            border-radius: 4px;
            margin-bottom: 1rem;
            font-size: 0.875rem;
        }
        
        .check-details pre {
            white-space: pre-wrap;
            word-wrap: break-word;
        }
        
        .suggestions {
            margin-top: 1rem;
        }
        
        .suggestions-title {
            font-weight: 600;
            color: #1f2937;
            margin-bottom: 0.5rem;
            display: flex;
            align-items: center;
            gap: 0.5rem;
        }
        
        .suggestions ul {
            list-style: none;
            padding-left: 0;
        }
        
        .suggestions li {
            padding: 0.5rem 0;
            padding-left: 1.5rem;
            position: relative;
        }
        
        .suggestions li:before {
            content: "→";
            position: absolute;
            left: 0;
            color: #6b7280;
        }
        
        footer {
            background: #f9fafb;
            padding: 2rem;
            text-align: center;
            color: #6b7280;
            border-top: 1px solid #e5e7eb;
        }
        
        .executive { padding: 1.25rem 2rem; border-top: 1px solid #e5e7eb; }
        .project-identity { font-size: 1.25rem; font-weight: 650; margin-top: 0.7rem; overflow-wrap: anywhere; }
        .identity-note { font-size: 0.8rem; opacity: 0.85; }
        .scope-table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
        .scope-table th, .scope-table td { padding: 0.45rem 0.3rem; border-bottom: 1px solid #dbe3ea; text-align: right; }
        .scope-table th:first-child { text-align: left; }
        .scope-table thead th { color: #17324d; font-size: 0.8rem; }
        .scope-table tr { break-inside: avoid; }
        @media (max-width: 560px) { .scope-table { font-size: 0.75rem; } .scope-table thead th { font-size: 0.68rem; } }
        .executive h2, .details-heading { font-size: 1.45rem; color: #17324d; margin-bottom: 0.6rem; }
        .executive h3 { font-size: 1.15rem; margin: 1.1rem 0 0.6rem; }
        .conclusion { font-size: 1.2rem; font-weight: 650; margin-bottom: 0.4rem; }
        .scope-note, .verification { color: #4b5563; font-size: 0.9rem; margin-top: 0.5rem; }
        .action { border: 1px solid #dbe3ea; border-left: 3px solid #53718a; border-radius: 6px; padding: 0.9rem; margin: 0.65rem 0; overflow-wrap: anywhere; }
        .action p { margin-top: 0.3rem; }
        .action-heading { display: flex; gap: 0.65rem; align-items: start; }
        .action-number { font-size: 1.2rem; color: #17324d; font-weight: 700; }
        .action-priority { font-size: 0.82rem; color: #4b5563; }
        .check-card { overflow-wrap: anywhere; }
        @media print {
            body {
                background: white;
                padding: 0;
            }
            
            .container { box-shadow: none; border-radius: 0; overflow: visible; }
            header { padding: 1rem; }
            .summary { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 0.35rem; padding: 0.6rem 1rem; }
            .summary-card { padding: 0.5rem; box-shadow: none; }
            .summary-card-title { font-size: 0.65rem; }
            .summary-card-value { font-size: 1.3rem; }
            .executive, .checks-section, .overall-status { padding: 1rem; }
            .action, .check-card, .check-header, .summary-card { break-inside: avoid; }
            .checks-section { padding-top: 0.75rem; }
            .checks-group { margin-bottom: 1.2rem; }
            .checks-group h3 { font-size: 1.15rem; margin-bottom: 0.6rem; }
            .check-card { padding: 0.75rem; margin-bottom: 0.65rem; }
            .check-header { margin-bottom: 0.4rem; }
            .check-name { font-size: 1rem; }
            .check-message { margin-bottom: 0.4rem; }
            .check-details { padding: 0.5rem; margin-bottom: 0.4rem; }
            .suggestions { margin-top: 0.5rem; }
            .suggestions li { padding-top: 0.2rem; padding-bottom: 0.2rem; }
            .overall-status h2 { margin-bottom: 0.2rem; }
            .checks-group:last-child { margin-bottom: 0; }
            footer { padding: 0.5rem 1rem; font-size: 0.75rem; break-inside: avoid; }
            h2, h3 { break-after: avoid; }
            .check-details pre { overflow-wrap: anywhere; }
            body { font-size: 10pt; }
        }
    </style>
</head>
<body>
    <div class="container">
        <header>
            <h1>
                <span>🛡️</span>
                <span>Security Reporter</span>
            </h1>
            <p class="subtitle">Security &amp; quality findings</p>
            <p class="project-identity">${report.project ? escapeHtml(report.project.name) + (report.project.version ? " · v" + escapeHtml(report.project.version) : "") : "Project not identified"}</p>
            <p class="identity-note">Declared package identity · not live deployment version</p>
            <div class="meta">
                <div class="meta-item">
                    <span>📅</span>
                    <span>${escapeHtml(new Date(report.timestamp).toLocaleString())}</span>
                </div>
                <div class="meta-item">
                    <span>⏱️</span>
                    <span>${escapeHtml(String(report.executionTime))}ms execution time</span>
                </div>
                <div class="meta-item">
                    <span>📊</span>
                    <span>${escapeHtml(report.projectType)} project</span>
                </div>
            </div>
        </header>

        <div class="summary">
            <div class="summary-card info">
                <div class="summary-card-title">Total Checks</div>
                <div class="summary-card-value">${report.summary.total}</div>
            </div>
            <div class="summary-card success">
                <div class="summary-card-title">Passed</div>
                <div class="summary-card-value">${report.summary.passed}</div>
            </div>
            <div class="summary-card warning">
                <div class="summary-card-title">Warnings</div>
                <div class="summary-card-value">${report.summary.warnings}</div>
            </div>
            <div class="summary-card critical">
                <div class="summary-card-title">Failed</div>
                <div class="summary-card-value">${report.summary.failed}</div>
            </div>
            <div class="summary-card skipped">
                <div class="summary-card-title">Skipped</div>
                <div class="summary-card-value">${report.summary.skipped}</div>
            </div>
        </div>

        <div class="overall-status">
            <h2>Overall Status: ${escapeHtml(report.overallStatus.toUpperCase())}</h2>
            <p class="scope-note">Status reflects the selected checks, not a numerical security rating.</p>
        </div>

        ${executive}
        <div class="checks-section">
            <h2 class="details-heading">Detailed check results</h2>
            ${
              criticalChecks.length > 0
                ? `
            <div class="checks-group">
                <h3>🔴 Critical Issues</h3>
                ${criticalChecks.map((check) => renderCheckCard(check, "critical")).join("")}
            </div>
            `
                : ""
            }

            ${
              errorChecks.length > 0
                ? `
            <div class="checks-group">
                <h3>🟠 Errors</h3>
                ${errorChecks.map((check) => renderCheckCard(check, "error")).join("")}
            </div>
            `
                : ""
            }

            ${
              warningChecks.length > 0
                ? `
            <div class="checks-group">
                <h3>⚠️ Warnings</h3>
                ${warningChecks.map((check) => renderCheckCard(check, "warning")).join("")}
            </div>
            `
                : ""
            }

            ${
              passedChecks.length > 0
                ? `
            <div class="checks-group">
                <h3>✅ Passed Checks</h3>
                ${passedChecks.map((check) => renderCheckCard(check, "pass")).join("")}
            </div>
            `
                : ""
            }
            ${
              skippedChecks.length > 0
                ? `
            <div class="checks-group">
                <h3>⭐️ Skipped</h3>
                ${skippedChecks.map((check) => renderCheckCard(check, "skipped")).join("")}
            </div>
            `
                : ""
            }
        </div>

        <footer>
            <p>Generated by <strong>security-reporter</strong></p>
            <p>Based on <a href="https://cheatsheetseries.owasp.org/cheatsheets/NPM_Security_Cheat_Sheet.html" target="_blank" rel="noopener noreferrer">OWASP NPM Security Best Practices</a></p>
        </footer>
    </div>
</body>
</html>`;

  return html;
};

/**
 * Helper: Render individual check card with XSS protection
 * FIX #9: All user data is escaped
 */
const renderCheckCard = (check: CheckResult, type: string): string => {
  const detailsHtml = check.details
    ? `
    <div class="check-details">
      <pre>${escapeHtml(typeof check.details === "string" ? check.details : JSON.stringify(check.details, null, 2))}</pre>
    </div>
  `
    : "";

  const suggestionsHtml =
    check.suggestions && check.suggestions.length > 0
      ? `
    <div class="suggestions">
      <div class="suggestions-title">💡 Suggestions</div>
      <ul>
        ${check.suggestions.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}
      </ul>
    </div>
  `
      : "";

  return `
    <div class="check-card ${escapeHtml(type)}">
      <div class="check-header">
        <div class="check-name">${escapeHtml(check.name)}</div>
        <span class="badge ${escapeHtml(check.severity)}">${escapeHtml(check.severity)}</span>
      </div>
      <div class="check-message">${escapeHtml(check.message)}</div>
      ${check.category === "hardening" ? `<p class="scope-note">Hardening · static configuration</p>` : ""}
      ${check.evidence ? `<p><strong>Evidence:</strong> ${escapeHtml(check.evidence)}</p>` : ""}
      ${check.impact ? `<p><strong>Why it matters:</strong> ${escapeHtml(check.impact)}</p>` : ""}
      ${detailsHtml}
      ${suggestionsHtml}
      ${check.verification ? `<p class="verification"><strong>Verify:</strong> ${escapeHtml(check.verification)}</p>` : ""}
    </div>
  `;
};

/**
 * Save HTML report to file
 */
export const saveHtmlReport = (report: ValidationReport, outputPath?: string): string => {
  const html = reportToHtml(report);
  const defaultPath = path.join(
    process.cwd(),
    `security-report-${new Date(report.timestamp).toISOString().split("T")[0]}.html`,
  );

  const finalPath = outputPath || defaultPath;
  fs.writeFileSync(finalPath, html, "utf-8");

  return finalPath;
};
