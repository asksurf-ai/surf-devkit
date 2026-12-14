// Check results for scripts/e2e/run-e2e.mjs. One normalised value drives the log
// line, the summary and the exit code, so they cannot disagree.

// ok: null = INFO (reported, not asserted); anything else is coerced to a boolean,
// so a check that evaluates to undefined (e.g. a missing element) fails.
export function createResults(log = console.log) {
  const results = [];

  function record(scenario, check, ok, detail = '') {
    const value = ok === null ? null : Boolean(ok);
    results.push({ scenario, check, ok: value, detail: String(detail) });
    log(`${tag(value)} [${scenario}] ${check}${detail ? ` - ${detail}` : ''}`);
    return value;
  }

  const failed = () => results.filter((r) => r.ok === false);
  const passed = () => results.filter((r) => r.ok === true);

  function summaryMarkdown(title) {
    const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\s+/g, ' ');
    const rows = [...failed(), ...results.filter((r) => r.ok !== false)].map(
      (r) => `| ${r.ok === false ? '**FAIL**' : tag(r.ok)} | ${cell(r.scenario)} | ${cell(r.check)} | ${cell(r.detail)} |`,
    );
    const nFailed = failed().length;
    return [
      `### ${title}: ${nFailed === 0 && passed().length > 0 ? 'passed' : `${nFailed} failed`}`,
      '',
      `${passed().length} passed, ${nFailed} failed.`,
      '',
      '| Result | Scenario | Check | Detail |',
      '| --- | --- | --- | --- |',
      ...rows,
      '',
    ].join('\n');
  }

  // Non-zero when any check failed or nothing was checked at all.
  const exitCode = () => (failed().length > 0 || passed().length === 0 ? 1 : 0);

  return { results, record, summaryMarkdown, exitCode, failed, passed };
}

function tag(value) {
  if (value === null) return 'INFO';
  return value ? 'PASS' : 'FAIL';
}
