const cases = [
  { id: 'paced-breathing', query: 'How do I use box breathing when I feel tense?', expected: 'breathing-box' },
  { id: 'equal-count-breathing', query: 'How do I inhale, hold and exhale for four counts?', expected: 'breathing-box' },
  { id: 'grounding', query: 'Walk me through the five senses grounding exercise', expected: 'grounding-54321' },
  { id: 'grounding-paraphrase', query: 'Name things I can see hear and physically feel', expected: 'grounding-54321' },
  { id: 'thought-record', query: 'How do I challenge automatic thoughts with balanced evidence?', expected: 'cbt-thought-record' },
  { id: 'sleep-habits', query: 'Tips for a steady wake time and reducing evening caffeine', expected: 'sleep-hygiene-basics' },
  { id: 'unrelated', query: 'Explain paleontology fossils and trilobites' },
  { id: 'identifier-only', query: 'alex@example.test 415-555-0199' }
];

async function evaluateRetrieval(service, evaluationCases = cases) {
  const results = [];
  for (const testCase of evaluationCases) {
    const result = await service.retrieveContext({ query: testCase.query, ...testCase.options });
    const rank = testCase.expected
      ? result.citations.findIndex(source => source.documentId === testCase.expected) + 1
      : 0;
    results.push({
      id: testCase.id,
      expected: testCase.expected,
      rank,
      passed: !result.degraded && (testCase.expected ? rank > 0 : result.citations.length === 0),
      retrievalMode: result.retrievalMode,
      fallbackReason: result.fallbackReason,
      degraded: result.degraded
    });
  }
  const positives = results.filter(result => result.expected);
  return {
    hitRate: positives.filter(result => result.rank > 0).length / positives.length,
    meanReciprocalRank: positives.reduce((sum, result) => sum + (result.rank ? 1 / result.rank : 0), 0) / positives.length,
    results
  };
}

module.exports = { evaluateRetrieval };
