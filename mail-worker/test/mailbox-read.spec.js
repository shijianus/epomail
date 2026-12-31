import { env } from 'cloudflare:test';
import { getTableColumns } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import emailService from '../src/service/email-service.js';
import starService from '../src/service/star-service.js';
import emailCrypto from '../src/utils/email-crypto-utils.js';
import { dbInit } from '../src/init/init.js';
import email from '../src/entity/email.js';
import account from '../src/entity/account.js';
import att from '../src/entity/att.js';
import { star } from '../src/entity/star.js';

const db = env.NOTICE_MAIL_DB;
const uid = 4;
function context(settings = {}) {
	const batch = vi.fn(statements => db.batch(statements));
	return { env: { ...env, MAIL_DB: { prepare: sql => db.prepare(sql), batch } },
		get: key => key === 'setting' ? { allMailMode: 1, welcomeExpireDays: 7, ...settings } : null,
		batch };
}
beforeAll(async () => {
	for (const [name, table] of Object.entries({ email, account, attachments: att, star })) {
		const columns = Object.values(getTableColumns(table)).map(column =>
			`"${column.name}" ${column.getSQLType()}${column.primary ? ' PRIMARY KEY' : ''}`);
		await db.prepare(`CREATE TABLE ${name} (${columns.join(',')})`).run();
	}
	await dbInit.v3_30DB(context());
	await dbInit.v3_30DB(context());
	await db.prepare("INSERT INTO account(account_id,user_id,is_del) VALUES (1,4,0),(2,4,1),(3,7,0)").run();
	const add = (id, user, acct, label, unread) => db.prepare(`INSERT INTO email
		(email_id,user_id,account_id,type,is_del,is_spam,is_official,labels,unread,subject,content,text,status,create_time)
		VALUES(?,?,?,0,0,0,0,?,?,?,?,'body',0,CURRENT_TIMESTAMP)`).bind(id,user,acct,label,unread,'message '+id,'content '+id);
	await db.batch([add(1,uid,1,'["tag"]',0), add(2,uid,1,'["tag"]',0), add(3,uid,1,'["tag"]',1),
		add(4,uid,1,'not json',0), add(5,uid,2,'[]',0), add(6,7,3,'["tag"]',0)]);
	await db.prepare('INSERT INTO star(user_id,email_id) VALUES (4,4),(7,1)').run();
});
beforeEach(() => vi.spyOn(emailService, 'ensureWelcomeEmailForUser').mockResolvedValue(null));
afterEach(() => vi.restoreAllMocks());

// Each case owns only the range it inserts into the isolated mailbox.
async function withMessages(n, run) {
	let last = 100;
	async function add(amount, subject = 'Budget review') {
		if (!amount) return;
		const first = last + 1;
		last += amount;
		await db.prepare(`INSERT INTO email(email_id,user_id,account_id,type,is_del,is_spam,is_official,subject,text,content,status,send_email,to_email)
			WITH RECURSIVE n(i) AS (VALUES(?) UNION ALL SELECT i+1 FROM n WHERE i<?)
			SELECT i,4,1,0,0,0,0,?,'agenda','item',0,'alice@example.com','bob@example.net' FROM n`)
			.bind(first, last, subject).run();
	}
	try {
		await add(n);
		await run(add);
	} finally {
		await db.batch([
			db.prepare('DELETE FROM star WHERE user_id=? AND email_id BETWEEN 101 AND ?').bind(uid, last),
			db.prepare('DELETE FROM email WHERE user_id=? AND email_id BETWEEN 101 AND ?').bind(uid, last)
		]);
	}
}

it.each([20, 21, 25, 41])('advances across all %i arrivals without skipping the oldest unseen ID', n => withMessages(n, async () => {
	const c = context();
	const latest = (cursor, incremental) => emailService.latest(c, { emailId: cursor, accountId: 1, allReceive: 0, incremental }, uid);
	expect((await latest(100))[0].emailId).toBe(100+n);
	const seen = [];
	for (let page = 0; page < 4; page++) {
		const batch = await latest(seen.at(-1) || 100, '1');
		expect(batch.length).toBeLessThanOrEqual(20);
		seen.push(...batch.reverse().map(row => row.emailId));
	}
	expect(seen).toEqual(Array.from({length:n}, (_,i) => i+101));
}));

it('uses the same folder scope for the initial page and polling', () => withMessages(5, async () => {
	const c = context();
	await db.prepare(`UPDATE email SET is_spam=(email_id=102), is_del=(email_id=103), type=(email_id=105),
		snoozed_time=CASE WHEN email_id=104 THEN '2030-01-01' END WHERE email_id BETWEEN 101 AND 105`).run();
	for (const folder of [undefined, 'spam', 'trash', 'snoozed', 'all']) {
		const args = { folder, type: 0, accountId: 1, allReceive: 0 };
		const page = await emailService.list(c, args, uid);
		const latest = await emailService.latest(c, { ...args, emailId:100, incremental:'1' }, uid);
		expect(latest.map(m => m.emailId)).toEqual(page.list.filter(m => m.emailId > 100).map(m => m.emailId));
	}
}));

const globalBudget = [106, 105, 104, 103, 102, 101];
it.each([
	['is:spam', [102]], ['is:trash', [103]], ['is:sent', [105]], ['from:me', [105]],
	['global:Budget', globalBudget], ['global: Budget', globalBudget],
	['global:subject:"Budget review"', globalBudget], ['global:is:trash', [103]]
])('keeps search scope identical for pages, change markers and incremental polling: %s', (keyword, ids) => withMessages(6, async () => {
	const c = context();
	await db.prepare(`UPDATE email SET is_spam=(email_id=102), is_del=(email_id=103), type=(email_id=105)
		WHERE email_id BETWEEN 101 AND 106`).run();
	const args = { type: '0', accountId: '1', allReceive: '0', keyword };
	const page = await emailService.list(c, args, uid);
	const batch = await emailService.latest(c, { ...args, incremental: '1', emailId: '100' }, uid);
	expect(page.list.map(row => row.emailId)).toEqual(ids);
	expect(page.total).toBe(ids.length);
	expect.soft(page.latestEmail.emailId).toBe(ids[0]);
	expect(batch.map(row => row.emailId)).toEqual(ids);
	expect(await emailService.latest(c, { ...args, incremental: '1', emailId: ids[0] }, uid)).toEqual([]);
}));

it.each([0, 20, 21, 41])('paginates and polls %i strict matches once, ignoring newer nonmatches', n => withMessages(n, async add => {
	const c = context();
	const derive = vi.spyOn(emailCrypto, 'getUserEmailCryptoKey');
	const args = { type: 0, keyword: 'subject:Budget exact:true case:true', size: 20 };
	const ids = Array.from({ length: n }, (_, i) => 101 + i);
	if (n) await db.prepare('INSERT INTO star(user_id,email_id) VALUES (4,101),(4,101)').run();
	await add(1, 'Budgeting');
	const paged = [];
	const polled = [];
	for (let i = 0; i <= Math.ceil(n / 20); i++) {
		const page = await emailService.list(c, { ...args, emailId: paged.at(-1) }, uid);
		expect(page.total).toBe(n);
		expect(page.latestEmail.emailId).toBe(ids.at(-1) || 0);
		const batch = await emailService.latest(c, { ...args, incremental: '1', emailId: polled.at(-1) || 100 }, uid);
		expect(batch.map(row => row.emailId)).toEqual(ids.slice(i * 20, i * 20 + 20).reverse());
		paged.push(...page.list.map(row => row.emailId));
		polled.push(...batch.reverse().map(row => row.emailId));
	}
	expect(polled).toEqual(ids);
	expect(paged).toEqual([...ids].reverse());
	expect(derive).not.toHaveBeenCalled();
}));

it('does not advance past a nonmatch or carry a previous search into its replacement', () => withMessages(1, async add => {
	const c = context();
	const find = keyword => emailService.list(c, { keyword }, uid);
	const before = await find('global:Budget');
	await add(1, 'Travel');
	const poll = keyword => emailService.latest(c, { keyword, incremental: 1, emailId: before.latestEmail.emailId }, uid);
	expect(await poll('global:Budget')).toEqual([]);
	expect(await find('global:Budget')).toMatchObject({ total: 1, latestEmail: { emailId: 101 } });
	expect(await find('global:Travel')).toMatchObject({ total: 1, latestEmail: { emailId: 102 } });
	expect((await poll('global:Travel')).map(row => row.emailId)).toEqual([102]);
	expect(await find('global:Missing')).toMatchObject({ total: 0, list: [], latestEmail: { emailId: 0 } });
}));

it.each([1, 2])('uses one key per mixed-history request, including cursor markers and polls (mode=%i)', mode => withMessages(3, async () => {
	const c = context({ allMailMode: mode });
	const key = await emailCrypto.getUserEmailCryptoKey(c.env, uid);
	await db.prepare('UPDATE email SET subject=? WHERE email_id=102').bind(await emailCrypto.encryptText('Budget review', key)).run();
	await db.prepare("UPDATE email SET subject='Other' WHERE email_id=103").run();
	const derive = vi.spyOn(emailCrypto, 'getUserEmailCryptoKey');
	const args = { keyword: 'global:subject:"Budget review"', size: 1, timeSort: 1 };
	const first = await emailService.list(c, args, uid);
	expect(first).toMatchObject({ total: 2, list: [{ emailId: 101 }], latestEmail: { emailId: 102, subject: 'Budget review' } });
	expect(derive).toHaveBeenCalledTimes(1);
	const next = await emailService.list(c, { ...args, emailId: 101, countTotal: 0 }, uid);
	expect(next).toMatchObject({ total: null, list: [{ emailId: 102, subject: 'Budget review' }], latestEmail: { emailId: 102 } });
	expect(derive).toHaveBeenCalledTimes(2);
	const batch = await emailService.latest(c, { ...args, incremental: 1, emailId: 100 }, uid);
	expect(batch.map(row => row.emailId)).toEqual([102, 101]);
	expect(derive).toHaveBeenCalledTimes(3);
}));

const longAddress = 'delivery-12345678-1234-4123-8123-123456789abc@example.com';
async function withAdminMail(split, run, settings = {}) {
	const c = context(settings);
	const users = split ? env.NOTICE_USER_DB : db;
	c.env.USER_DB = split ? users : c.env.MAIL_DB;
	await users.prepare('CREATE TABLE user(user_id INTEGER PRIMARY KEY, email TEXT NOT NULL)').run();
	try {
		await users.prepare(`INSERT INTO user(user_id,email) VALUES (91,'owner@example.net'),(92,?)`).bind(longAddress).run();
		// Include a historical mailbox and a distinct, active mailbox for user 92.
		// A correspondent using the searched address (205/206) is not its owner.
		await db.prepare(`INSERT INTO account(account_id,user_id,is_del,email) VALUES
			(91,91,0,?),(92,92,1,?),(93,92,0,'else@example.net')`).bind(longAddress, longAddress).run();
		await db.prepare(`INSERT INTO email(email_id,user_id,account_id,type,is_del,is_spam,status,name,subject,send_email,to_email)
			VALUES (201,91,91,1,0,1,0,'Alice','Budget',?,'other@example.net'),
			(202,91,91,0,0,0,0,'Alice','Budget','other@example.net',?),
			(203,92,92,0,0,1,0,'Alice','Budget','other@example.net',?),
			(204,91,91,0,0,1,6,'Alice','Budget','other@example.net',?),
			(205,92,93,0,0,1,0,'Bob','Other',?,'else@example.net'),
			(206,92,93,1,0,1,0,'Bob','Other','else@example.net',?)`)
			.bind(longAddress, longAddress, longAddress, longAddress, longAddress, longAddress).run();
		await run(c);
	} finally {
		try {
			await db.batch([
				db.prepare('DELETE FROM email WHERE user_id IN (91,92) AND email_id BETWEEN 201 AND 206'),
				db.prepare('DELETE FROM account WHERE user_id IN (91,92) AND account_id BETWEEN 91 AND 93')
			]);
		} finally {
			await users.prepare('DROP TABLE user').run();
		}
	}
}

it.each([false, true])('admin userEmail resolves matching owners and returns an empty page for no owner (split=%s)', split => withAdminMail(split, async c => {
	const page = await emailService.allList(c, { userEmail: 'Owner@', size: '20' });
	expect(page.list.map(row => row.emailId)).toEqual([202, 201]);
	expect(page.list[0].userEmail).toBe('owner@example.net');
	expect(page.total).toBe(2);
	expect(page.latestEmail.emailId).toBe(202);
	expect(await emailService.allList(c, { userEmail: 'absent@example.net' }))
		.toMatchObject({ list: [], total: 0, latestEmail: { emailId: 0 } });
}));

it.each([false, true])('admin accountEmail matches the full long address on sender or recipient (split=%s)', split => withAdminMail(split, async c => {
	for (const accountEmail of ['delivery-', longAddress.toUpperCase()]) {
		const page = await emailService.allList(c, { accountEmail, size: '20' });
		expect(page.list.map(row => row.emailId)).toEqual([203, 202, 201]);
		expect(page.total).toBe(3);
	}
	expect(await emailService.allList(c, { accountEmail: longAddress + '.invalid' }))
		.toMatchObject({ list: [], total: 0, latestEmail: { emailId: 0 } });
}));

it.each([false, true])('combines owner and mailbox across pages, totals, markers and polls (split=%s)', split => withAdminMail(split, async c => {
	const args = { userEmail: 'OWNER@example.net', accountEmail: longAddress, name: 'ali', subject: 'budget', size: 1 };
	const first = await emailService.allList(c, args);
	const second = await emailService.allList(c, { ...args, emailId: 202 });
	const ascending = await emailService.allList(c, { ...args, timeSort: '1' });
	expect(first).toMatchObject({ total: 2, latestEmail: { emailId: 202 }, list: [{ emailId: 202 }] });
	for (const page of [second, ascending]) {
		expect(page).toMatchObject({ total: 2, latestEmail: { emailId: 202 }, list: [{ emailId: 201 }] });
	}
	const batch = await emailService.allEmailLatest(c, { ...args, incremental: 1, emailId: 200 });
	expect(batch.map(row => row.emailId)).toEqual([202, 201]);
	expect(await emailService.allList(c, { ...args, accountEmail: 'other@example.net' }))
		.toMatchObject({ list: [], total: 0, latestEmail: { emailId: 0 } });
	expect(await emailService.allEmailLatest(c, { userEmail: 'absent@example.net', incremental: 1, emailId: 0 })).toEqual([]);
}));

it.each([0, 2])('applies admin privacy before owner filters and excludes saving mail (mode=%i)', mode => withAdminMail(true, async c => {
	const args = { userEmail: 'owner@', accountEmail: longAddress };
	const ids = mode === 0 ? [201] : [];
	const page = await emailService.allList(c, args);
	expect(page.list.map(row => row.emailId)).toEqual(ids);
	expect(page.total).toBe(ids.length);
	expect(page.latestEmail.emailId).toBe(ids[0] || 0);
	const batch = await emailService.allEmailLatest(c, { ...args, incremental: '1', emailId: '200' });
	expect(batch.map(row => row.emailId)).toEqual(ids);
}, { allMailMode: mode }));

it('does not require encryption configuration for strict searches of plaintext rows', () => withMessages(2, async () => {
	const c = context();
	const derive = vi.spyOn(emailCrypto, 'getUserEmailCryptoKey');
	const result = await emailService.list(c, { type: 0, keyword: 'subject:Budget exact:true case:true' }, uid);
	expect(result.list.map(row => row.emailId)).toEqual([102, 101]);
	expect(derive).not.toHaveBeenCalled();
}));

it.each([1, 2])('matches structured queries and starred messages in mailbox mode %i', mode => withMessages(2, async () => {
	const c = context({ allMailMode: mode });
	const key = await emailCrypto.getUserEmailCryptoKey(c.env,uid);
	if (mode === 2) await db.prepare('UPDATE email SET subject=? WHERE email_id=101').bind(await emailCrypto.encryptText('Budget review',key)).run();
	await db.prepare("UPDATE email SET type=1,subject='Budgeting' WHERE email_id=102").run();
	await db.prepare('INSERT INTO star(user_id,email_id) VALUES (4,101)').run();
	const find = async keyword => (await emailService.list(c, { type:0, keyword },uid)).list.map(m => m.emailId);
	for (const query of ['alice@example.com','from:alice@example.com','to:bob@example.net','subject:"Budget review"',
		'from:alice subject:Budget body:agenda','global: subject:Budget exact:true','Budget case:true']) {
		expect(await find(query), query).toEqual([101]);
	}
	expect(await find('budget case:true')).toEqual([]);
	expect(await find('from:me')).toEqual([102]);
	expect(await find('is:sent')).toEqual([102]);
	const starred = await starService.list(c, { keyword:'subject:Budget' },uid);
	expect(starred.list.map(m => m.emailId)).toEqual([101]);
}));

it.each([0, 1])('returns exact first totals, then scans from the cursor in sort order %i', timeSort => withMessages(1200, async () => {
	const c = context({ allMailMode:2 });
	const decrypt = vi.spyOn(emailCrypto, 'decryptEmailList');
	const query = { type:0, keyword:'from:alice subject:Budget', size:50, timeSort };
	const first = await emailService.list(c, query, uid);
	expect(first.total).toBe(1200);
	expect(decrypt.mock.calls.reduce((n,[rows]) => n + rows.length,0)).toBe(1200);
	const ids = first.list.map(m => m.emailId);
	for (let i=0; i<2; i++) {
		decrypt.mockClear();
		const next = await emailService.list(c, { ...query, emailId:ids.at(-1), countTotal:'0' }, uid);
		expect(next.total).toBeNull();
		expect(decrypt.mock.calls.reduce((n,[rows]) => n + rows.length,0)).toBeLessThanOrEqual(100);
		ids.push(...next.list.map(m => m.emailId));
	}
	expect(ids).toEqual(Array.from({length:150}, (_,i) => timeSort ? 101+i : 1300-i));
	const legacy = await emailService.list(c, { ...query, emailId:ids.at(-1) }, uid);
	expect(legacy.total).toBe(1200);
}), 30000);

it('accepts exactly 10,000 candidates and refuses an incomplete result beyond the limit', () => withMessages(10001, async () => {
	const c = context({ allMailMode:2 });
	const query = { type:0, keyword:'from:alice subject:Budget', size:1 };
	await expect(emailService.list(c, query, uid)).rejects.toMatchObject({errorCode:'search_too_broad'});
	await db.prepare('DELETE FROM email WHERE email_id=101 AND user_id=4').run();
	const result = await emailService.list(c,query,uid);
	expect(result.total).toBe(10000);
	expect(result.list.map(row => row.emailId)).toEqual([10101]);
}), 60000);

it('reads a full compatible first page and cursor in one read batch, skipping plaintext key derivation', async () => {
	const c = context();
	const key = vi.spyOn(emailCrypto, 'getUserEmailCryptoKey');
	const first = await emailService.list(c, { type: 0, size: 1 }, uid);
	expect(first).toMatchObject({ total: 4, latestEmail: { emailId: 4, content: 'content 4' },
		list: [{ emailId: 4, isStar: 1, hash: expect.any(String), attList: [] }] });
	expect(first.latestEmail).not.toHaveProperty('starId');
	expect(c.batch).toHaveBeenCalledTimes(1);
	expect(c.batch.mock.calls[0][0]).toHaveLength(3);
	const second = await emailService.list(c, { type: 0, size: 2, emailId: 4 }, uid);
	expect(second.list.map(item => item.emailId)).toEqual([3,2]);
	expect(second.latestEmail.emailId).toBe(4);
	expect(second.total).toBe(4);
	expect(await emailService.searchSuggestions(c,{ query:'message 1',type:'subject_include' },uid)).toEqual(['message 1']);
	expect((await emailService.selectById(c,1,uid)).isStar).toBe(0);
	expect(await emailService.selectById(c,1,7)).toBeUndefined();
	expect(key).not.toHaveBeenCalled();
});
it('expires an official notice before returning the page or total and preserves its trash timestamp', async () => {
	const c = context();
	await db.prepare("UPDATE email SET is_official=1,create_time='2000-01-01',snoozed_time='2020-01-01' WHERE email_id=4").run();
	const page = await emailService.list(c, { type: 0 }, uid);
	expect(page.latestEmail.emailId).toBe(3);
	expect(page.total).toBe(3);
	const trash = await emailService.list(c, { folder:'trash' }, uid);
	expect(trash.list[0]).toMatchObject({ emailId:4, isDel:1, snoozedTime:null, trashedAt:expect.any(String) });
});
it('uses one sidebar batch for grouped labels with malformed and other-owner data', async () => {
	const c = context();
	const result = await emailService.getSidebarStats(c, uid);
	expect(result.inboxUnread).toBe(4);
	expect(result.labelStats.tag).toEqual({ unread:2, read:1 });
	expect(c.batch).toHaveBeenCalledTimes(1);
});
it('reuses the encryption key across content search and its newest marker and reads mixed existing data', async () => {
	const c = context({allMailMode:2});
	const ring = await emailCrypto.getUserEmailCryptoKey(c.env,uid);
	const ciphertext = await emailCrypto.encryptText('needle',ring);
	await db.prepare('UPDATE email SET subject=? WHERE email_id=4').bind(ciphertext).run();
	const key = vi.spyOn(emailCrypto,'getUserEmailCryptoKey');
	const result = await emailService.list(c, { type:0, keyword:'subject:needle' },uid);
	expect(result).toMatchObject({ total:1, latestEmail:{ emailId:4,subject:'needle' },list:[{ emailId:4,subject:'needle' }] });
	expect(key).toHaveBeenCalledTimes(1);
	const plainMode = await emailService.list(context(), { type:0,size:1 },uid);
	expect(plainMode.latestEmail.subject).toBe('needle');
	expect(plainMode.list[0].subject).toBe('needle');
});

it('counts encrypted-search matches beyond a full page using only the predicate fields', async () => {
	const c = context({ allMailMode: 2 });
	await db.prepare(`INSERT INTO email(email_id,user_id,account_id,type,is_del,is_spam,is_official,subject,text,content)
		WITH RECURSIVE n(i) AS (VALUES(100) UNION ALL SELECT i+1 FROM n WHERE i<203)
		SELECT i,4,1,0,0,0,0,'needle','text','full html' FROM n`).run();
	const decrypt = vi.spyOn(emailCrypto, 'decryptEmailList');
	const result = await emailService.list(c, { type: 0, size: 1, keyword: 'subject:needle' }, uid);
	expect(result.total).toBe(104);
	expect(result.list[0]).toMatchObject({ emailId: 203, content: 'full html' });
	expect(Object.keys(decrypt.mock.calls[1][0][0]).sort()).toEqual(['emailId','subject']);
});

it('attaches only files matching the parent owner and mailbox and keeps the query marker private', async () => {
	const c = context();
	const add = (id, owner, mailbox, kind) => db.prepare(
		'INSERT INTO attachments(att_id,email_id,user_id,account_id,type,key) VALUES (?,4,?,?,?,?)'
	).bind(id, owner, mailbox, kind, 'fixture-' + id);
	await db.batch([add(20,uid,1,0), add(21,7,1,0), add(22,uid,2,0), add(23,uid,1,1)]);
	const page = await emailService.list(c, {type:0}, uid);
	const detail = await emailService.selectById(c,4,uid);
	expect(detail.attList.map(file => file.attId)).toEqual([20]);
	expect(page.list[0].attList).toEqual(detail.attList);
	expect(page.list[1].attList).toEqual([]);
	for (const row of [page.latestEmail, ...page.list, detail]) expect(row).not.toHaveProperty('hasFileAttachments');
});

it('finds scoped Unicode, literal and encrypted subjects after early unrelated titles', async () => {
	const c = context();
	await db.prepare(`INSERT INTO email(email_id,user_id,account_id,subject)
		WITH RECURSIVE n(i) AS (VALUES(100) UNION ALL SELECT i+1 FROM n WHERE i<145)
		SELECT i,4,1,'a filler ' || i FROM n`).run();
	const key = await emailCrypto.getUserEmailCryptoKey(c.env,uid);
	const otherKey = await emailCrypto.getUserEmailCryptoKey(c.env,7);
	const ins = (owner, accountId, subject) => db.prepare('INSERT INTO email(user_id,account_id,subject) VALUES (?,?,?)').bind(owner,accountId,subject);
	await db.batch([ins(uid,1,'ŻÓŁTY %_ Kit'), ins(uid,1,await emailCrypto.encryptText('visible %_',key)),
		ins(uid,1,await emailCrypto.encryptText('private %_',otherKey)), ins(7,3,'other owner %_'), ins(uid,2,'other mailbox %_')]);
	const find = query => emailService.searchSuggestions(c,{query,type:'subject_include',accountId:1},uid);
	expect((await find('%_')).sort()).toEqual(['visible %_', 'ŻÓŁTY %_ Kit'].sort());
	expect(await find('żółty')).toEqual(['ŻÓŁTY %_ Kit']);
	expect(await find('kit')).toEqual(['ŻÓŁTY %_ Kit']);
	const derive = vi.spyOn(emailCrypto, 'getUserEmailCryptoKey');
	expect(await find('filler')).toHaveLength(15);
	expect(derive).not.toHaveBeenCalled();
});

it('searches a large plaintext mailbox completely and reports incomplete encrypted scans explicitly', async () => {
	const c = context();
	await db.prepare(`INSERT INTO email(email_id,user_id,account_id,subject)
		WITH RECURSIVE n(i) AS (VALUES(100) UNION ALL SELECT i+1 FROM n WHERE i<10100)
		SELECT i,4,1,CASE WHEN i=10100 THEN 'needle at end' ELSE 'ordinary title' END FROM n`).run();
	const find = query => emailService.searchSuggestions(c,{query,type:'subject_include',accountId:1},uid);
	expect(await find('needle')).toEqual(['needle at end']);
	await db.prepare("UPDATE email SET subject='enc:v1:legacy-fixture' || email_id WHERE email_id>=100").run();
	await expect(emailService.searchSuggestions(c,{query:'absent',type:'subject_include',accountId:1},uid))
		.rejects.toMatchObject({ code:400, errorCode:'search_too_broad' });
});
