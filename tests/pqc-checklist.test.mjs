import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const documentUrl = new URL('../doc/epomail-pqc-development-plan.md', import.meta.url);
const checklist = readFileSync(documentUrl, 'utf8');
const sections = Object.fromEntries([...checklist.matchAll(/<a id="([\w-]+)"><\/a>([\s\S]*?)(?=<a id="|$)/g)]
	.map(([, anchor, body]) => [anchor, [...body.matchAll(/^- \[([ x])\] (.+)$/gm)].map(([, mark, label]) => ({
		id: label.match(/^\*\*([\w.-]+)\*\*/)?.[1], done: mark === 'x'
	}))]));

test('PQC checklist summaries match the boxes and retain all original IDs', () => {
	for (const anchor of ['work', 'local', 'tests', 'gates', 'signoff']) {
		const items = sections[anchor];
		assert.ok(items?.length, `missing #${anchor}`);
		assert.ok(checklist.split('<a id="scope">')[0].includes(` ${items.filter(item => item.done).length}/${items.length}](#${anchor})`),
			`update #${anchor} progress`);
	}
	assert.deepEqual(sections.work.map(item => item.id), ['T1', 'T2', 'A1', 'A2', 'A3', 'E0', 'E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'G1']);
	const cases = Object.entries({ T: 4, A: 7, E: 2, K: 5, M: 7, R: 6, D: 2, U: 1, P: 1, G: 3 });
	assert.deepEqual(sections.tests.map(item => item.id), cases.flatMap(([group, count]) =>
		Array.from({ length: count }, (_, i) => `${group}0${i + 1}`)));
	assert.deepEqual(sections.gates.map(item => item.id), ['G-T', 'G-A', 'G-E0', 'G-E', 'G-P']);
	assert.equal(sections.signoff.length, 6);
});

test('PQC local evidence is uniquely numbered and its repository links resolve', () => {
	const ids = sections.local.map(item => item.id);
	assert.equal(new Set(ids).size, ids.length);
	for (const id of ids) assert.match(id, /^L-[A-Z]\d+$/);
	for (const [, target] of checklist.matchAll(/\]\(([^)]+)\)/g)) {
		if (target.startsWith('#')) assert.ok(Object.hasOwn(sections, target.slice(1)), `missing ${target}`);
		else if (!target.startsWith('https://')) assert.ok(existsSync(new URL(target, documentUrl)), `missing ${target}`);
	}
});

test('PQC local evidence cannot satisfy a release dependency by itself', () => {
	const items = [...sections.work, ...sections.tests, ...sections.gates];
	const done = new Set(items.filter(item => item.done).map(item => item.id));
	const dependencies = {
		T1: ['T01', 'T02', 'T03'], T2: ['T1', 'T04', 'U01'],
		A1: ['D01'], A2: ['A1'], A3: ['A2'],
		E0: ['E01', 'E02', 'P01'], E1: ['G-E0'], E2: ['G-E0'], E3: ['E1'], E4: ['E2', 'E3'], E5: ['E3'], E6: ['E4', 'E5'],
		'G-T': ['T1', 'T2'], 'G-A': ['A1', 'A2', 'A3', 'A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'D02'], 'G-E0': ['E0'],
		'G-E': ['G-E0', 'E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'D01', 'D02', 'U01'],
		'G-P': ['G1'], G1: ['G01', 'G02', 'G03']
	};
	const ids = new Set(items.map(item => item.id));
	for (const [id, required] of Object.entries(dependencies)) {
		assert.ok(ids.has(id));
		for (const parent of required) {
			assert.ok(ids.has(parent), `unknown prerequisite: ${parent}`);
			if (done.has(id)) assert.ok(done.has(parent), `${id} requires ${parent}`);
		}
	}
});
