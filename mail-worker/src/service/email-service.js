import { forwardIntentStatements } from './forward-consent.js';
import { authoritativeCampaign } from './global-broadcast-operation.js';
import { cachedWelcome, completeWelcomeChecks, hasWelcomeReceipt, persistGlobal, persistWelcome } from './official-mail-receipt.js';
import { mailOrm as orm, userOrm } from '../entity/orm';
import { getUserDb, getMailDb } from '../utils/db-accessor';
import email from '../entity/email';
import { auditLog } from '../entity/audit-log';
import auditService from './audit-service';
import { attConst, emailConst, isDel, settingConst } from '../const/entity-const';
import { and, desc, eq, gt, inArray, lt, count, asc, sql, ne, or, like, lte, gte } from 'drizzle-orm';
import { star } from '../entity/star';
import settingService from './setting-service';
import accountService from './account-service';
import BizError from '../error/biz-error';
import emailUtils from '../utils/email-utils';
import fileUtils from '../utils/file-utils';
import { Resend } from 'resend';
import attService from './att-service';
import { parseHTML } from 'linkedom';
import userService from './user-service';
import roleService from './role-service';
import user from '../entity/user';
import starService from './star-service';
import { t } from '../i18n/i18n'
import domainUtils from '../utils/domain-uitls';
import account from "../entity/account";
import { att } from '../entity/att';
import telegramService from './telegram-service';
import emailCryptoUtils from '../utils/email-crypto-utils';
import emailKeyMigrationService from './email-key-migration-service.js';
import { DEFAULT_WELCOME_SUBJECT, DEFAULT_WELCOME_CONTENT, getWelcomeTemplate, getGlobalAnnouncementTemplate, getLocaleByLang, getSenderNameByLang, getUserFallbackNameByLang, formatDateByLang, normalizeLangKey } from '../const/welcome-template';
import { isAdminEmail, isAdminUser } from '../utils/admin-utils';
import hashUtils from '../utils/hash-utils';
import verifyUtils from '../utils/verify-utils';
import storageQuotaService from './storage-quota-service';
import { assertOutboundAllowed } from '../utils/outbound-policy.js';
import safeLogger from '../utils/safe-logger.js';
import { mailSha256, normalizeMailAddress, assertMailRowSize, buildBoundedInserts, prepareMailQuery } from '../utils/mail-pipeline.js';
import { mailTransactionGuard } from '../utils/mail-transaction.js';
import mailOutboundService, { closeExternalUnknown, readSendStatus } from './mail-outbound-service.js';
import { deliverLocalMail } from './mail-local-delivery-service.js';
import mailLifecycleService, { MAIL_LIFECYCLE_LIMITS } from './mail-lifecycle-service.js';
import { reserveInboundQuota } from './mail-reliability-service.js';
import rateLimit from '../utils/rate-limit.js';
import { RESERVED_SYSTEM_LABELS } from '../email/rule-engine.js';
import { updateSessionUserFields } from '../utils/session-auth-store.js';

export function isOfficialEmailRow(item) {
	return item?.isOfficial === 1;
}

const ENCRYPTED_SEARCH_BATCH = 100;
// The default mailbox quota is 5,000 messages. Keep the scan bounded well above
// that while preventing an unbounded decrypt loop if a deployment raises it.
const ENCRYPTED_SEARCH_MAX_ROWS = 10000;

const hasFileAttachments = sql`EXISTS (SELECT 1 FROM attachments a WHERE a.email_id = email.email_id
	AND a.user_id = email.user_id AND a.account_id = email.account_id AND a.type = ${attConst.type.ATT})`;

function hasEncryptedFields(row) {
	return emailCryptoUtils.ENCRYPTED_FIELDS.some(field => typeof row?.[field] === 'string' && row[field].startsWith(emailCryptoUtils.CIPHER_PREFIX));
}

// Parse quoted fields before flags so a literal such as subject:"is:spam"
// cannot change the scope. Support both global:word and global: word.
function parseMailSearch(input) {
	const fields = {};
	const flags = new Set();
	const keyword = String(input ?? '').replace(/(?:^|\s)(global:)?(from|to|subject|subject_or_body|body|larger|smaller|before|after|label):(?:"([^"]+)"|(\S+))/ig,
		(_, global, key, quoted, value) => {
			if (global) flags.add('global:');
			if (key.toLowerCase() === 'from' && value?.toLowerCase() === 'me') flags.add('is:sent');
			else fields[key.toLowerCase()] = quoted || value;
			return ' ';
		}).replace(/(?:^|\s)global:/ig, () => {
			flags.add('global:');
			return ' ';
		}).replace(/(?:^|\s)(is:sent|is:spam|is:trash|is:draft|hl:off|exact:true|case:true)(?=\s|$)/ig, (_, flag) => {
			flags.add(flag.toLowerCase());
			return ' ';
		}).trim().replace(/\s+/g, ' ');
	const scope = {
		isGlobal: flags.has('global:'), isSent: flags.has('is:sent'),
		isSpam: flags.has('is:spam'), isTrash: flags.has('is:trash')
	};
	return { fields, flags, keyword, scope };
}

// Share folder rules between page reads, the latest marker and incremental delivery.
function folderConditions(folder, type, { isGlobal, isTrash, isSpam, isSent } = {}) {
	const conditions = [];
	if (folder === 'star') conditions.push(sql`EXISTS (SELECT 1 FROM star s WHERE s.email_id = email.email_id AND s.user_id = email.user_id)`);
	if (!isGlobal || isTrash) conditions.push(eq(email.isDel, folder === 'trash' || isTrash ? 1 : 0));
	if (isSpam || (!isGlobal && folder === 'spam')) conditions.push(eq(email.isSpam, 1));
	else if (!isGlobal && !['trash', 'snoozed', 'all', 'star'].includes(folder)) conditions.push(eq(email.isSpam, 0));
	if (!isGlobal && folder === 'snoozed') conditions.push(sql`${email.snoozedTime} IS NOT NULL`);
	else if (!isGlobal && !['trash', 'spam', 'star'].includes(folder)) conditions.push(sql`(${email.snoozedTime} IS NULL OR ${email.isOfficial} = 1)`);
	if (isSent) conditions.push(eq(email.type, emailConst.type.SEND));
	else if (!isGlobal && folder === 'all') conditions.push(eq(email.type, emailConst.type.RECEIVE));
	else if (!isGlobal && !folder && type !== undefined) conditions.push(eq(email.type, type));
	return conditions;
}

function includesNeedle(value, needle, terms) {
	let text = String(value ?? '');
	if (!terms.caseSensitive) {
		text = text.toLowerCase();
		needle = needle.toLowerCase();
	}
	if (!terms.exact) return text.includes(needle);
	const word = /[\p{L}\p{N}_]/u;
	for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
		if (!word.test(text[at - 1] || '') && !word.test(text[at + needle.length] || '')) return true;
	}
	return false;
}

/**
 * Content matching for the encrypted-search path. SQLite cannot compare a
 * LIKE pattern against AES-GCM ciphertext, so the visible fields are compared
 * after decryption. All filters are combined with the same AND semantics as
 * the plaintext SQL path.
 */
export function matchesContentSearch(row, terms) {
	if (terms.from && !includesNeedle(row.sendEmail, terms.from, terms) && !includesNeedle(row.name, terms.from, terms)) return false;
	if (terms.to && !includesNeedle(row.toEmail, terms.to, terms) && !includesNeedle(row.toName, terms.to, terms)) return false;
	if (terms.subject && !includesNeedle(row.subject, terms.subject, terms)) return false;
	if (terms.subjectOrBody
		&& !includesNeedle(row.subject, terms.subjectOrBody, terms)
		&& !includesNeedle(row.text, terms.subjectOrBody, terms)) return false;
	if (terms.body && !includesNeedle(row.text, terms.body, terms)) return false;
	if (terms.keyword) {
		const keywordHit = ['subject', 'name', 'sendEmail', 'toEmail', 'text']
			.some(field => includesNeedle(row[field], terms.keyword, terms));
		if (!keywordHit) return false;
	}
	const visibleSize = String(row.text || '').length + String(row.content || '').length;
	if (Number.isFinite(terms.sizeAtLeast) && visibleSize < terms.sizeAtLeast) return false;
	if (Number.isFinite(terms.sizeAtMost) && visibleSize > terms.sizeAtMost) return false;
	return true;
}

// D1 caps LIKE/GLOB patterns at 50 bytes including wildcards. A bound
// substring also treats % and _ in addresses and search terms literally.
function containsText(column, value) {
	return sql`instr(lower(${column}), lower(${String(value)})) > 0`;
}

function mailboxRows(c, userId) {
	// Older stores may have two star records for a single message. A join
	// would duplicate that message and consume two positions in a cursor page.
	const starId = sql`(SELECT s.star_id FROM star s WHERE s.email_id = email.email_id AND s.user_id = ${userId} ORDER BY s.star_id LIMIT 1)`;
	return orm(c).select({ ...email, hasFileAttachments, starId })
		.from(email).innerJoin(account, eq(account.accountId, email.accountId));
}

function mailMarker(row) {
	if (!row) return null;
	const { starId, hasFileAttachments, ...marker } = row;
	return marker;
}

// One scope without a page cursor for the page, total, newest row and polling.
async function mailboxSearch(c, params, userId, legacyLatest = false) {
	let accountId = Number(params.accountId || 0);
	let allReceive = Number(params.allReceive);
	if (!Number.isSafeInteger(accountId) || accountId < 0) return null;
	if (accountId) {
		const row = await accountService.selectById(c, accountId);
		if (!row || row.userId !== userId) return null;
		if (Number.isNaN(allReceive)) allReceive = row.allReceive;
	} else if (allReceive === 0 || (legacyLatest && Number.isNaN(allReceive))) {
		const [row] = await accountService.list(c, { size: 1 }, userId);
		if (!row) return null;
		accountId = row.accountId;
		if (Number.isNaN(allReceive)) allReceive = row.allReceive;
	} else {
		allReceive = 1;
	}

	const { fields, flags, keyword, scope } = parseMailSearch(params.keyword);
	const { from, to, subject, subject_or_body: subjectOrBody, body, before, after, label } = fields;
	const exact = flags.has('exact:true');
	const caseSensitive = flags.has('case:true');
	const strict = exact || caseSensitive;
	const sizeAtLeast = Number.parseInt(fields.larger, 10);
	const sizeAtMost = Number.parseInt(fields.smaller, 10);
	const bySize = Number.isFinite(sizeAtLeast) || Number.isFinite(sizeAtMost);
	const contentTerms = {
		exact, caseSensitive, from: strict ? from : null, to: strict ? to : null,
		subject, subjectOrBody, body, keyword, sizeAtLeast, sizeAtMost
	};
	const commonConditions = [eq(email.userId, userId), eq(account.userId, email.userId), eq(account.isDel, isDel.NORMAL)];
	if (!allReceive) commonConditions.push(eq(email.accountId, accountId));
	if (legacyLatest) {
		commonConditions.push(eq(email.isDel, isDel.NORMAL), eq(email.type, emailConst.type.RECEIVE));
	} else {
		const folder = ['all', 'trash', 'spam', 'snoozed', 'star'].includes(params.folder) ? params.folder : undefined;
		commonConditions.push(...folderConditions(folder, params.type ?? emailConst.type.RECEIVE, scope));
	}
	if (from) commonConditions.push(or(containsText(email.sendEmail, from), containsText(email.name, from)));
	if (to) commonConditions.push(or(containsText(email.toEmail, to), containsText(email.toName, to)));
	if (before) commonConditions.push(lt(email.createTime, before));
	if (after) commonConditions.push(gt(email.createTime, after));
	if (label) commonConditions.push(containsText(email.labels, JSON.stringify(label)));

	const settingData = await settingService.query(c);
	const hasContent = Boolean(subject || subjectOrBody || body || keyword || bySize);
	let scanContent = strict && Boolean(hasContent || from || to);
	if (hasContent && Number(settingData.allMailMode) !== 1) {
		scanContent = true;
	} else if (hasContent) {
		// Mode 1 can contain ciphertext from before a mode switch. Never reject
		// such candidates by comparing ciphertext to the requested visible text.
		const predicates = [];
		if (subject) predicates.push(containsText(email.subject, subject));
		if (subjectOrBody) predicates.push(or(containsText(email.subject, subjectOrBody), containsText(email.text, subjectOrBody)));
		if (body) predicates.push(containsText(email.text, body));
		if (keyword) predicates.push(or(...[email.subject, email.name, email.sendEmail, email.toEmail, email.text]
			.map(column => containsText(column, keyword))));
		const length = sql`ifnull(length(${email.text}), 0) + ifnull(length(${email.content}), 0)`;
		if (Number.isFinite(sizeAtLeast)) predicates.push(gte(length, sizeAtLeast));
		if (Number.isFinite(sizeAtMost)) predicates.push(lte(length, sizeAtMost));
		const prefix = emailCryptoUtils.CIPHER_PREFIX;
		const columns = [];
		if (subject || subjectOrBody || keyword) columns.push(email.subject);
		if (body || subjectOrBody || keyword || bySize) columns.push(email.text);
		if (bySize) columns.push(email.content);
		const encrypted = or(...columns.map(column => sql`substr(${column}, 1, ${prefix.length}) = ${prefix}`));
		if (!scanContent) {
			scanContent = Boolean(await orm(c).select({ id: email.emailId }).from(email)
				.innerJoin(account, eq(account.accountId, email.accountId))
				.where(and(...commonConditions, encrypted)).limit(1).get());
		}
		commonConditions.push(scanContent ? or(and(...predicates), encrypted) : and(...predicates));
	}
	return { commonConditions, contentTerms, scanContent, accountId, settingData };
}

function pageSize(value) {
	// SQLite treats LIMIT -1 as unlimited. Never let the caller disable paging.
	const size = Number(value);
	return Number.isInteger(size) && size > 0 ? Math.min(size, 50) : 20;
}

function adminMailVisibility(mode) {
	const saved = ne(email.status, emailConst.status.SAVING);
	if (Number(mode) === 1) return saved;
	if (Number(mode) !== 0) return sql`0`;
	return and(saved, or(eq(email.isSpam, 1), eq(email.isDel, isDel.DELETE), eq(email.status, emailConst.status.NOONE)));
}

// Do not mix user and mailbox bindings. The account belongs to MAIL_DB,
// whereas the owner's login address belongs to USER_DB.
async function adminMailConditions(c, params) {
	const mode = Number((await settingService.query(c))?.allMailMode);
	if (mode !== 0 && mode !== 1) return null;
	const conditions = [adminMailVisibility(mode)];
	const { type, name, subject, accountEmail, userEmail, keyword } = params;
	if (type === 'send') conditions.push(eq(email.type, emailConst.type.SEND));
	if (type === 'receive') conditions.push(eq(email.type, emailConst.type.RECEIVE));
	if (type === 'delete') conditions.push(eq(email.isDel, isDel.DELETE));
	if (type === 'noone') conditions.push(eq(email.status, emailConst.status.NOONE));
	if (userEmail) {
		const match = containsText(user.email, userEmail);
		if (getUserDb(c) === getMailDb(c)) {
			conditions.push(inArray(email.userId, userOrm(c).select({ id: user.userId }).from(user).where(match)));
		} else {
			// A JSON array uses one D1 binding even for more than 100 matches.
			const { ids } = await userOrm(c).select({ ids: sql`json_group_array(${user.userId})` }).from(user).where(match).get();
			if (ids === '[]') return null;
			conditions.push(sql`${email.userId} IN (SELECT value FROM json_each(${ids}))`);
		}
	}
	if (accountEmail) {
		// Match the owning mailbox, not the correspondent on the other end.
		const match = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(accountEmail)
			? sql`${account.email} = ${accountEmail} COLLATE NOCASE` : containsText(account.email, accountEmail);
		conditions.push(sql`EXISTS (SELECT 1 FROM account WHERE ${account.accountId} = ${email.accountId}
			AND ${account.userId} = ${email.userId} AND ${match})`);
	}
	if (name) conditions.push(containsText(email.name, name));
	if (subject) conditions.push(containsText(email.subject, subject));
	if (keyword) conditions.push(or(...[email.name, email.subject, email.sendEmail, email.toEmail]
		.map(column => containsText(column, keyword))));
	return conditions;
}

async function addAdminOwners(c, list) {
	const ids = [...new Set(list.map(row => row.userId).filter(Boolean))];
	const owners = new Map();
	if (ids.length) {
		// Enrichment is optional, but resolving an actual filter above is not.
		const rows = await userOrm(c).select({ userId: user.userId, email: user.email }).from(user)
			.where(inArray(user.userId, ids)).all().catch(() => []);
		for (const row of rows) owners.set(row.userId, row.email);
	}
	for (const row of list) row.userEmail = owners.get(row.userId) || '';
}

// On a shared D1 binding the mailbox and its current case decision belong
// to the same SQL snapshot. With distinct bindings each table stays on its owner.
async function loadSenderAccount(c, accountId, userId) {
	const mailDb = getMailDb(c);
	const userDb = getUserDb(c);
	const shared = mailDb === userDb;
	const banPredicate = "warning_type='ban' AND status='banned'";
	let accountRow;
	try {
		const decision = shared ? `, EXISTS(SELECT 1 FROM audit_log b
			WHERE b.email=a.email AND ${banPredicate}) AS banned` : '';
		accountRow = await mailDb.prepare(`SELECT a.email, a.user_id AS userId, a.status${decision}
			FROM account a WHERE a.account_id=? AND a.is_del=0`).bind(accountId).first();
	} catch {
		throw new BizError('Send safety checks are unavailable', 503, 'send_policy_unavailable');
	}
	if (!accountRow) throw new BizError(t('senderAccountNotExist'));
	if (accountRow.userId !== userId) throw new BizError(t('sendEmailNotCurUser'));
	if (Number(accountRow.status) === 1) throw new BizError('该发信邮箱已被系统安全策略限制使用', 403);
	if (!shared) {
		try {
			accountRow.banned = await userDb.prepare(`SELECT 1 FROM audit_log
				WHERE email=? AND ${banPredicate} LIMIT 1`).bind(accountRow.email).first();
		} catch {
			throw new BizError('Send safety checks are unavailable', 503, 'send_policy_unavailable');
		}
	}
	if (accountRow.banned) throw new BizError('该发信地址当前处于安全封禁状态，无法外发邮件', 403);
	return accountRow;
}

const emailService = {

	async list(c, params, userId) {
		if (userId) {
			try {
				await this.ensureWelcomeEmailForUser(c, userId);
			} catch (e) {
				console.warn('ensureWelcomeEmailForUser in list failed:', e.message);
			}
		}

		const scope = await mailboxSearch(c, params, userId);
		if (!scope) return { list: [], total: 0, latestEmail: null };
		const { commonConditions, contentTerms, scanContent, accountId, settingData } = scope;
		const emailId = Number(params.emailId) || 0;
		const timeSort = Number(params.timeSort) === 1;
		const size = pageSize(params.size);
		const firstNewestPage = !emailId && !timeSort;

		const expireDays = settingData.welcomeExpireDays;
		const expiredNotice = and(eq(email.userId, userId),
			sql`is_official = 1 AND is_del = 0 AND datetime(create_time, '+' || ${expireDays} || ' days') < datetime('now')`);
		const expireNotices = () => orm(c).update(email).set({
			isDel: 1, trashedAt: sql`COALESCE(trashed_at, CURRENT_TIMESTAMP)`, snoozedTime: null, snoozedEndTime: null
		}).where(expiredNotice).run().catch(() => null);

		let list;
		let total;
		let latestEmail;
		if (scanContent) {
			if (expireDays > 0) await expireNotices();
			({ list, total, latestEmail } = await this.searchEncryptedEmails(c, {
				commonConditions, contentTerms, timeSort, emailId: emailId || (timeSort ? 0 : Number.MAX_SAFE_INTEGER),
				size, userId, countTotal: !emailId || String(params.countTotal) !== '0'
			}));
		} else {
			// Cursor and sort apply to the page only. The total and newest marker
			// must still cover the entire search, including on an empty final page.
			const cursor = emailId ? (timeSort ? gt(email.emailId, emailId) : lt(email.emailId, emailId)) : undefined;
			const pageQuery = mailboxRows(c, userId).where(and(...commonConditions, cursor))
				.orderBy(timeSort ? asc(email.emailId) : desc(email.emailId)).limit(size);
			const totalQuery = orm(c).select({ total: count() }).from(email)
				.innerJoin(account, eq(account.accountId, email.accountId)).where(and(...commonConditions));
			const queries = [pageQuery, totalQuery];
			if (!firstNewestPage) queries.push(orm(c).select({ ...email }).from(email)
				.innerJoin(account, eq(account.accountId, email.accountId)).where(and(...commonConditions))
				.orderBy(desc(email.emailId)).limit(1));
			// Probe the sparse official-mail index in the same read batch. Most
			// requests have nothing to expire and can stay entirely read-only.
			const checkExpiry = expireDays > 0;
			const expiryQuery = orm(c).select({ emailId: email.emailId }).from(email).where(expiredNotice).limit(1);
			let results = await orm(c).batch(checkExpiry ? [...queries, expiryQuery] : queries);
			if (checkExpiry && results[queries.length].length && await expireNotices()) {
				results = await orm(c).batch(queries);
			}
			const [rows, totals] = results;
			list = rows;
			total = totals[0].total;
			latestEmail = firstNewestPage ? null : results[2][0];
			if (userId && (list.some(hasEncryptedFields) || hasEncryptedFields(latestEmail))) {
				const key = await emailCryptoUtils.getEmailRecordKey(c.env, userId, [...list, latestEmail]);
				list = await emailCryptoUtils.decryptEmailList(list, key);
				if (hasEncryptedFields(latestEmail)) latestEmail = await emailCryptoUtils.decryptEmailRecord(latestEmail, key);
			}
			if (firstNewestPage) latestEmail = mailMarker(list[0]);
		}

		list = list.map(item => {
			const isOfficial = isOfficialEmailRow(item);
			return {
				...item,
				isStar: item.starId != null ? 1 : 0,
				isOfficial: isOfficial ? 1 : 0,
				content: (!item.content && isOfficial) ? (settingData.welcomeContent || DEFAULT_WELCOME_CONTENT) : item.content,
				expireDays: isOfficial ? (settingData.welcomeExpireDays ?? 7) : 0
			};
		});

		await this.emailAddAtt(c, list);

		await hashUtils.addEmailHashes(list, c.env.jwt_secret, () => userId);

		if (!latestEmail) {
			latestEmail = {
				emailId: 0,
				accountId: accountId,
				userId: userId,
			}
		}

		return { list, total, latestEmail };
	},

	// Scan only the fields needed to decide membership. Neither a nonmatching
	// encrypted body nor a plaintext batch should force a key for a subject search.
	async searchEncryptedEmails(c, { commonConditions, contentTerms, timeSort, emailId, size, userId, countTotal = true, includeMarker = true }) {
		const fields = { emailId: email.emailId };
		const bySize = Number.isFinite(contentTerms.sizeAtLeast) || Number.isFinite(contentTerms.sizeAtMost);
		if (contentTerms.subject || contentTerms.subjectOrBody || contentTerms.keyword) fields.subject = email.subject;
		if (contentTerms.body || contentTerms.subjectOrBody || contentTerms.keyword || bySize) fields.text = email.text;
		if (bySize) fields.content = email.content;
		if (contentTerms.keyword || contentTerms.from) Object.assign(fields, { name: email.name, sendEmail: email.sendEmail });
		if (contentTerms.keyword || contentTerms.to) Object.assign(fields, { toEmail: email.toEmail, toName: email.toName });

		// The formats of later batches are unknown. Load the complete ring once,
		// only upon seeing ciphertext, and share it with this request's page/marker.
		let key;
		const decrypt = async rows => {
			if (!key && rows.some(hasEncryptedFields)) key = await emailCryptoUtils.getUserEmailCryptoKey(c.env, userId);
			return emailCryptoUtils.decryptEmailList(rows, key);
		};
		const scan = async (ascending, cursor, wanted, countAll) => {
			let scanned = 0;
			let total = 0;
			let newest = 0;
			const ids = [];
			while (scanned < ENCRYPTED_SEARCH_MAX_ROWS) {
				const remaining = ENCRYPTED_SEARCH_MAX_ROWS - scanned;
				const limit = Math.min(remaining, !countAll && !scanned ? wanted : ENCRYPTED_SEARCH_BATCH);
				const rows = await orm(c).select(fields).from(email)
					.innerJoin(account, eq(account.accountId, email.accountId))
					.where(and(...commonConditions, ascending ? gt(email.emailId, cursor) : lt(email.emailId, cursor)))
					.orderBy(ascending ? asc(email.emailId) : desc(email.emailId))
					.limit(limit + (limit === remaining ? 1 : 0)).all();
				if (rows.length > remaining) throw new BizError('Search is too broad; narrow the filters', 400, 'search_too_broad');
				if (!rows.length) break;
				scanned += rows.length;
				cursor = rows.at(-1).emailId;
				for (const row of await decrypt(rows)) {
					if (hasEncryptedFields(row) || !matchesContentSearch(row, contentTerms)) continue;
					total++;
					newest = Math.max(newest, row.emailId);
					if (countAll && !(ascending ? row.emailId > emailId : row.emailId < emailId)) continue;
					if (ids.length < wanted) ids.push(row.emailId);
				}
				if (rows.length < limit || (!countAll && ids.length === wanted)) break;
			}
			return { ids, total, newest };
		};

		// Legacy pages need an exact total. Cursor-only pages start at the cursor
		// and probe just the newest match separately; polls need no marker at all.
		const start = timeSort ? 0 : Number.MAX_SAFE_INTEGER;
		const page = await scan(timeSort, countTotal ? start : emailId, size, countTotal);
		let newest = includeMarker ? page.newest : 0;
		if (includeMarker && !countTotal) newest = (await scan(false, Number.MAX_SAFE_INTEGER, 1, false)).newest;
		const ids = new Set(page.ids);
		if (newest) ids.add(newest);
		const rows = ids.size ? await mailboxRows(c, userId)
			.where(and(...commonConditions, inArray(email.emailId, [...ids]))).all() : [];
		const visible = rows.some(hasEncryptedFields) ? await decrypt(rows) : rows;
		const byId = new Map(visible.map(row => [row.emailId, row]));
		return {
			list: page.ids.map(id => byId.get(id)).filter(Boolean), total: countTotal ? page.total : null,
			latestEmail: mailMarker(byId.get(newest))
		};
	},

	async delete(c, params, userId) {
		return mailLifecycleService.moveToTrash(c, params, userId);
	},

	async reportNotSpam(c, params, userId) {
		const emailRows = await mailLifecycleService.restoreMail(c, params, userId);

		if (emailRows.length === 0) return;

		// 2. Extract unique senders
		const senders = [];
		for (const row of emailRows) {
			if (row.sendEmail) {
				const match = row.sendEmail.match(/<([^>]+)>/);
				const cleanSender = match ? match[1].trim() : row.sendEmail.trim();
				if (!senders.includes(cleanSender)) {
					senders.push(cleanSender);
				}
			}
		}

		if (senders.length === 0) return;

		// 3. Add senders to user's Whitelist (信任名单)
		const userRow = await userOrm(c).select().from(user).where(eq(user.userId, userId)).get();
		let customLabels = userRow.customLabels;
		let labelsObj = [];
		try {
			labelsObj = JSON.parse(customLabels || '[]');
			if (!Array.isArray(labelsObj)) {
			   if (labelsObj && Array.isArray(labelsObj.customLabels)) {
				   labelsObj = labelsObj.customLabels;
			   } else {
				   labelsObj = [];
			   }
			}
		} catch (e) {
			labelsObj = [];
		}

		let whitelistLabel = labelsObj.find(l => l.name === '信任名单');
		if (!whitelistLabel) {
			whitelistLabel = {
				id: Date.now().toString(),
				name: '信任名单',
				actions: { priority: 1, stopProcessing: true },
				rules: [{
					id: Date.now().toString() + 'r',
					condition: { type: 'sender_is', value: '' },
					exception: { type: 'none', value: '' }
				}]
			};
			labelsObj.push(whitelistLabel);
		}

		// Update sender list
		const cond = whitelistLabel.rules[0].condition;
		const existingSenders = cond.value ? cond.value.split(',').map(s => s.trim()) : [];
		
		let updated = false;
		for (const s of senders) {
			if (!existingSenders.includes(s)) {
				existingSenders.push(s);
				updated = true;
			}
		}

		if (updated) {
			cond.value = existingSenders.join(',');
			
			// ensure priority
			whitelistLabel.actions = { priority: 1, stopProcessing: true };

			// Save back
			const serialized = JSON.stringify(labelsObj);
			await userOrm(c).update(user).set({ customLabels: serialized }).where(eq(user.userId, userId)).run();
			await updateSessionUserFields(c, userId, { customLabels: serialized });
		}

		// In Mode 0 (Privacy Mail Mode): Restored emails are back in Inbox, so encrypt them
		const settingRow = await settingService.query(c);
		const mode = Number(settingRow?.allMailMode);
		if (mode === 0 && userId) {
			const cryptoKey = await emailCryptoUtils.getEmailRecordKey(c.env, userId);
			for (const row of emailRows) {
				const encrypted = await emailCryptoUtils.encryptEmailRecord(row, cryptoKey);
				await orm(c).update(email).set({
					subject: encrypted.subject,
					content: encrypted.content,
					text: encrypted.text,
					code: encrypted.code
				}).where(eq(email.emailId, row.emailId)).run();
			}
		}
	},

	async setSpam(c, params, userId) {
		return mailLifecycleService.setMailSpam(c, params, userId);
	},

	async reportSpam(c, params, userId) {
		const { emailIds } = params;
		const reportCategory = (typeof params.reportCategory === 'string' ? params.reportCategory : 'spam').trim().slice(0, 64) || 'spam';
		const reportReason = (typeof params.reportReason === 'string' ? params.reportReason : '').trim().slice(0, 2000);
		const emailIdList = Array.isArray(emailIds) ? emailIds.map(Number) : String(emailIds).split(',').map(Number);
		if (emailIdList.length === 0) return [];

		await rateLimit.check(c, { scope: 'report-spam', limit: 30, windowSeconds: 3600, subject: `user:${userId}` });

		const emailRows = await mailLifecycleService.setMailSpam(c, { emailIds, isSpam: true }, userId);

		const senders = [];
		for (const row of emailRows) {
			const rawSender = row.sendEmail || '';
			const match = rawSender.match(/<([^>]+)>/);
			const cleanSender = (match ? match[1] : rawSender).trim().toLowerCase();
			if (cleanSender && !senders.includes(cleanSender)) {
				senders.push(cleanSender);
			}
		}

		if (senders.length === 0) return emailRows;

		// 3. Update user's personal customLabels
		const userRow = await userOrm(c).select().from(user).where(eq(user.userId, userId)).get();
		if (userRow) {
			let customLabels = userRow.customLabels;
			let labelsObj = [];
			try {
				const parsed = JSON.parse(customLabels || '[]');
				if (Array.isArray(parsed)) {
					labelsObj = parsed;
				} else if (parsed && typeof parsed === 'object') {
					if (Array.isArray(parsed.allLabels)) labelsObj = parsed.allLabels;
					else if (Array.isArray(parsed.customLabels)) labelsObj = parsed.customLabels;
				}
			} catch (e) {
				labelsObj = [];
			}

			// If present in 信任名单, remove from it
			const whitelistLabel = labelsObj.find(l => l.name === '信任名单');
			if (whitelistLabel && whitelistLabel.rules?.[0]?.condition) {
				const cond = whitelistLabel.rules[0].condition;
				const wSenders = cond.value ? cond.value.split(',').map(s => s.trim().toLowerCase()) : [];
				const filtered = wSenders.filter(s => !senders.includes(s));
				cond.value = filtered.join(',');
			}

			// Find or create user's personal blacklist / spam filter rule
			let blacklistLabel = labelsObj.find(l => l.name === '黑名单' || l.name === '个人拦截');
			if (!blacklistLabel) {
				blacklistLabel = {
					id: Date.now().toString(),
					name: '黑名单',
					color: '#ef4444',
					icon: 'fluent:shield-dismiss-20-regular',
					listVis: false,
					actions: { targetFolder: 'spam', priority: 1, stopProcessing: true },
					rules: [{
						id: Date.now().toString() + 'r',
						condition: { type: 'sender_is', value: '' },
						exception: { type: 'none', value: '' }
					}]
				};
				labelsObj.push(blacklistLabel);
			}

			if (!blacklistLabel.rules || blacklistLabel.rules.length === 0) {
				blacklistLabel.rules = [{
					id: Date.now().toString() + 'r',
					condition: { type: 'sender_is', value: '' },
					exception: { type: 'none', value: '' }
				}];
			}
			if (!blacklistLabel.actions) {
				blacklistLabel.actions = { targetFolder: 'spam', priority: 1, stopProcessing: true };
			} else {
				blacklistLabel.actions.targetFolder = 'spam';
				blacklistLabel.actions.priority = 1;
				blacklistLabel.actions.stopProcessing = true;
			}

			const bCond = blacklistLabel.rules[0].condition;
			const existingBlackSenders = bCond.value ? bCond.value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean) : [];
			let updated = false;
			for (const s of senders) {
				if (!existingBlackSenders.includes(s)) {
					existingBlackSenders.push(s);
					updated = true;
				}
			}

			if (updated) {
				bCond.value = existingBlackSenders.join(',');
				const serialized = JSON.stringify(labelsObj);
				await userOrm(c).update(user).set({ customLabels: serialized }).where(eq(user.userId, userId)).run();
				await updateSessionUserFields(c, userId, { customLabels: serialized });
			}
		}

		// 4. Report to Admin Audit Center as Anomalous Threat (异常威胁)
		try {
			const setting = await settingService.query(c).catch(() => ({}));
			if (setting?.auditLogEnabled !== 0) {
				await auditService.ensureTables(c);
				for (const cleanSender of senders) {
				// Check whether sender is an internal user
				const internalUser = await userOrm(c).select().from(user).where(eq(user.email, cleanSender)).get();
				const isInternal = !!internalUser ? 1 : 0;

				// Check if there is an active/pending report for this sender in audit_log
				const existingReport = await userOrm(c).select().from(auditLog).where(
					and(
						eq(auditLog.email, cleanSender),
						eq(auditLog.warningType, 'risk'),
						sql`${auditLog.status} IN ('active', 'pending')`
					)
				).get();

				const categoryLabel = reportCategory || 'spam';
				const appendNote = `[${new Date().toISOString().slice(0, 16)}] 用户检举: ${categoryLabel}${reportReason ? ` (${reportReason})` : ''}`;
				const dedupeKey = `report-spam:${userId}:${await mailSha256(cleanSender)}`;
				let duplicate = false;
				try { duplicate = (await c.env.kv.get(dedupeKey)) === '1'; } catch (_) {}

				if (existingReport) {
					// Aggregation within same active cycle: increment count and raise
					// priority. A single user reporting the same sender repeatedly
					// within the window must not keep inflating the risk score.
					if (!duplicate) {
						const newCount = (existingReport.reportedByOthers || 0) + 1;
						await userOrm(c).update(auditLog).set({
							reportedByOthers: newCount,
							priority: 'CRITICAL', // Higher weight
							riskLevel: 'high',
							detailText: (existingReport.detailText ? existingReport.detailText + '\n' : '') + appendNote
						}).where(eq(auditLog.id, existingReport.id)).run();
					}
				} else {
					// Historical count across closed/expired/banned records
					const histRow = await userOrm(c).select({ count: count() }).from(auditLog).where(
						and(
							eq(auditLog.email, cleanSender),
							eq(auditLog.eventType, 'user_reported')
						)
					).get();
					const historyReports = (histRow?.count || 0);
					const initialCount = historyReports + 1;

					await userOrm(c).insert(auditLog).values({
						ticketId: 'THR-' + Date.now().toString(36).toUpperCase(),
						email: cleanSender,
						warningType: 'risk',
						eventType: 'user_reported',
						category: 'security',
						actionText: isInternal
							? `{${cleanSender}} 站内用户被举报违规 (${categoryLabel})`
							: `{${cleanSender}} 外部邮件被站内用户检举 (${categoryLabel})`,
						detailText: `检举类别: ${categoryLabel}。描述: ${reportReason || '用户举报该邮件'}。主体类型: ${isInternal ? '站内注册用户 (内部邮件)' : '外部发信地址 (外部邮件)'}。` + (historyReports > 0 ? ` [历史累计举报 ${initialCount} 次]` : ''),
						ip: internalUser?.createIp || '',
						geo: '',
						device: internalUser?.device || 'Mail-Client',
						deviceType: 'desktop',
						fingerprint: '',
						isInternal,
						reportCategory: categoryLabel,
						reportReason: reportReason || '',
						reportedByOthers: initialCount,
						priority: initialCount >= 3 ? 'CRITICAL' : 'HIGH',
						riskLevel: 'high',
						status: 'active',
						recommendedAction: isInternal ? 'mute_account' : 'blacklist_sender'
					}).run();
				}
				if (!duplicate) {
					try {
						await c.env.kv.put(dedupeKey, '1', { expirationTtl: 86400 });
					} catch (_) {}
				}
			}
		}
		} catch (auditErr) {
			console.warn('reportSpam audit_log report failed:', auditErr.message);
		}
		return emailRows;
	},

	async updateLabels(c, params, userId) {
		const { emailId, labels } = params;
		const existing = await orm(c).select({ labels: email.labels }).from(email).where(
			and(eq(email.userId, userId), eq(email.emailId, Number(emailId)))
		).get();
		if (!existing) return;
		let existingList = [];
		try {
			const parsed = JSON.parse(existing.labels || '[]');
			if (Array.isArray(parsed)) existingList = parsed;
		} catch (_) {}
		const existingSet = new Set(existingList);
		let incomingList = [];
		if (Array.isArray(labels)) {
			incomingList = labels;
		} else if (typeof labels === 'string') {
			try {
				const parsed = JSON.parse(labels);
				if (Array.isArray(parsed)) incomingList = parsed;
			} catch (_) {}
		}
		const filtered = incomingList
			.filter(lbl => typeof lbl === 'string' && lbl.trim())
			.map(lbl => lbl.trim())
			.filter(lbl => !RESERVED_SYSTEM_LABELS.has(lbl) || existingSet.has(lbl));
		const labelsStr = JSON.stringify([...new Set(filtered)]);
		await orm(c).update(email).set({ labels: labelsStr }).where(
			and(eq(email.userId, userId), eq(email.emailId, Number(emailId)))
		).run();
	},

	async setSnooze(c, params, userId) {
		const { emailIds, time, endTime } = params;
		const emailIdList = Array.isArray(emailIds) ? emailIds.map(Number) : String(emailIds).split(',').map(Number);
		await orm(c).update(email).set({ snoozedTime: time, snoozedEndTime: endTime }).where(
			and(
				eq(email.userId, userId),
				inArray(email.emailId, emailIdList)))
			.run();
	},

	async restore(c, params, userId) {
		return mailLifecycleService.restoreMail(c, params, userId);
	},

	async clearTrashAndSpam(c) {
		return mailLifecycleService.clearTrashAndSpam(c);
	},

	async receive(c, params, cidAttList, r2domain, recovery = null) {
		params.content = this.imgReplace(params.content, cidAttList, r2domain);
		const settingRow = await settingService.query(c);
		let dbParams = { ...params, isOfficial: 0 };
		if (params.userId && emailCryptoUtils.shouldEncryptEmail(settingRow?.allMailMode, params)) {
			const cryptoKey = await emailCryptoUtils.getEmailRecordKey(c.env, params.userId);
			dbParams = await emailCryptoUtils.encryptEmailRecord(dbParams, cryptoKey);
		}
		assertMailRowSize(dbParams);
		if (!params.receiveClaimKey) return orm(c).insert(email).values(dbParams).returning().get();
		if (!recovery?.leaseToken) throw new BizError('Inbound delivery requires a claim lease', 409, 'inbound_claim_lost');
		const existing = await orm(c).select().from(email).where(eq(email.receiveClaimKey, params.receiveClaimKey)).get();
		const stored = existing || dbParams;
		if (params.userId) {
			const quota = recovery.quota;
			if (!quota || quota.dbFull) throw new BizError('Recipient storage is unavailable', 503, 'quota_unavailable');
			const bodyBytes = ['subject', 'text', 'content', 'code'].reduce((sum, field) =>
				sum + new TextEncoder().encode(String(stored[field] || '')).byteLength, 0);
			await reserveInboundQuota(c, { claimKey: params.receiveClaimKey, leaseToken: recovery.leaseToken,
				userId: params.userId, incomingBytes: bodyBytes + recovery.attachmentBytes,
				maxStorageBytes: quota.maxStorageBytes, maxEmails: quota.maxEmails,
				bypass: quota.bypassStorage === true || quota.byoStorageEnabled === 1,
				quotaStorageBlocked: quota.quotaStorageBlocked === true });
		}
		if (existing) return existing;
		const db = getMailDb(c);
		const guard = mailTransactionGuard(c, `EXISTS(SELECT 1 FROM mail_receive_claim
			WHERE claim_key=? AND lease_token=? AND state='SAVING' AND lease_until>unixepoch())`, [params.receiveClaimKey, recovery.leaseToken]);
		const result = await db.batch([guard.before, prepareMailQuery(c, orm(c).insert(email).values(dbParams).returning()),
			db.prepare(`UPDATE mail_receive_claim SET reserved_bytes=?,reserved_count=0
				WHERE claim_key=? AND lease_token=? AND state='SAVING'`).bind(recovery.attachmentBytes, params.receiveClaimKey, recovery.leaseToken), guard.after]);
		const id = result[1].results?.[0]?.email_id;
		return orm(c).select().from(email).where(eq(email.emailId, id)).get();
	},

	async completeInboundReceive(c, { claimKey, leaseToken, emailId, status, isDel: delStatus, isSpam: spamStatus, attachmentRows = [], forwardPlan = null }) {
		const mailDb = getMailDb(c);
		const assertion = mailTransactionGuard(c, `EXISTS (
			SELECT 1 FROM mail_receive_claim c JOIN email e ON e.email_id=?
			WHERE c.claim_key=? AND c.lease_token=? AND c.state='SAVING' AND c.lease_until>unixepoch()
			AND e.receive_claim_key=c.claim_key AND e.status=?)`, [emailId, claimKey, leaseToken, emailConst.status.SAVING]);
		const statements = [assertion.before,
			mailDb.prepare('DELETE FROM attachments WHERE email_id=?').bind(emailId)];

		const rows = attachmentRows.map(row => ({
			userId: row.userId,
			emailId,
			accountId: row.accountId,
			key: row.key,
			filename: row.filename,
			mimeType: row.mimeType,
			size: row.size,
			type: row.type,
			disposition: row.disposition,
			related: row.related,
			contentId: row.contentId,
			encoding: row.encoding
		}));
		let chunk = [];
		for (const row of rows) {
			const candidate = [...chunk, row];
			const query = orm(c).insert(att).values(candidate);
			if (query.toSQL().params.length > 100) {
				if (!chunk.length) throw new Error('One attachment row exceeds the D1 bind limit');
				const compiled = orm(c).insert(att).values(chunk).toSQL();
				statements.push(mailDb.prepare(compiled.sql).bind(...compiled.params));
				chunk = [row];
				if (orm(c).insert(att).values(chunk).toSQL().params.length > 100) throw new Error('One attachment row exceeds the D1 bind limit');
			} else {
				chunk = candidate;
			}
		}
		if (chunk.length) {
			const compiled = orm(c).insert(att).values(chunk).toSQL();
			statements.push(mailDb.prepare(compiled.sql).bind(...compiled.params));
		}
		statements.push(mailDb.prepare(`
			UPDATE email SET status = ?, is_del = ?, is_spam = ?,
				trashed_at = CASE WHEN ? = 1 THEN COALESCE(trashed_at, CURRENT_TIMESTAMP) ELSE NULL END,
				spam_at = CASE WHEN ? = 1 THEN COALESCE(spam_at, CURRENT_TIMESTAMP) ELSE NULL END
			WHERE email_id = ? AND receive_claim_key = ? AND status = ?
				AND EXISTS (SELECT 1 FROM mail_receive_claim WHERE claim_key = ? AND lease_token = ? AND state = 'SAVING')
		`).bind(status, delStatus, spamStatus, delStatus, spamStatus, emailId, claimKey, emailConst.status.SAVING, claimKey, leaseToken));
		statements.push(mailDb.prepare(`
			UPDATE mail_receive_claim SET state = 'COMPLETE', email_id = ?, reserved_bytes = 0, reserved_count = 0,
				lease_until = 0, last_error = NULL, updated_at = CURRENT_TIMESTAMP
			WHERE claim_key = ? AND lease_token = ? AND state = 'SAVING'
				AND EXISTS (SELECT 1 FROM email WHERE email_id = ? AND receive_claim_key = ? AND status = ?)
		`).bind(emailId, claimKey, leaseToken, emailId, claimKey, status));

		statements.push(...forwardIntentStatements(c, forwardPlan, claimKey));
		for (const row of rows) statements.push(mailDb.prepare('DELETE FROM object_deletion_queue WHERE object_key=? AND user_id=?').bind(row.key, row.userId));
		statements.push(assertion.after);
		await mailDb.batch(statements);
		return await orm(c).select().from(email).where(eq(email.emailId, emailId)).get();
	},


	/**
	 * Inbound delivery can be retried by the sending MTA (and the same message
	 * can be delivered twice). A recent row with the same Message-ID for the
	 * same account is treated as a duplicate. Empty/missing Message-IDs never
	 * participate, and the window is deliberately short so a re-used ID cannot
	 * suppress later legitimate mail indefinitely.
	 */
	async findRecentDuplicate(c, messageId, accountId = 0, windowMinutes = 10) {
		const id = typeof messageId === 'string' ? messageId.trim() : '';
		if (!id) return null;

		const minutes = Math.max(1, Math.min(Number(windowMinutes) || 10, 60));
		try {
			return await getMailDb(c).prepare(`
				SELECT email_id AS emailId, user_id AS userId, account_id AS accountId, status
				FROM email
				WHERE message_id = ? AND account_id = ?
				  AND create_time >= datetime('now', ?)
				ORDER BY email_id DESC
				LIMIT 1
			`).bind(id, Number(accountId) || 0, `-${minutes} minutes`).first();
		} catch (_) {
			// A missing/legacy column must not block inbound delivery.
			return null;
		}
	},

	//邮件发送
	async send(c, params, userId) {

		let {
			accountId, //发送账号id
			name, //发件人名字
			sendType, //发件类型
			emailId, //邮件id，如果是回复邮件会带
			receiveEmail, //收件人邮箱
			text, //邮件纯文本
			content, //邮件内容
			subject, //邮件标题
			attachments = [],
			forwarding = false,
			idempotencyKey
		} = params;

		idempotencyKey ||= crypto.randomUUID();
		receiveEmail = [...new Set((Array.isArray(receiveEmail) ? receiveEmail : []).map(normalizeMailAddress))];

		if (!Array.isArray(receiveEmail) || receiveEmail.length === 0 || receiveEmail.length > 100) {
			throw new BizError('收件人列表无效 / Invalid recipient list');
		}
		for (const address of receiveEmail) {
			if (typeof address !== 'string' || !verifyUtils.isEmail(address)) {
				throw new BizError('收件人邮箱格式无效 / Invalid recipient address');
			}
		}
		if (subject !== undefined && (typeof subject !== 'string' || subject.length > 998)) {
			throw new BizError('邮件主题过长 / Email subject too long');
		}
		content = typeof content === 'string' ? content : '';
		text = typeof text === 'string' ? text : '';
		if (content.length > 5 * 1024 * 1024) {
			throw new BizError('邮件正文过大 / Email body too large');
		}
		if (!Array.isArray(attachments) || attachments.length > 50) {
			throw new BizError('附件数量无效 / Invalid attachment count');
		}

		const settingRow = await settingService.query(c);
		const { resendTokens, r2Domain, send, domainList } = settingRow;

		let { imageDataList, html } = await attService.toImageUrlHtml(c, content, userId);

		//判断是否关闭发件功能
		if (send === settingConst.send.CLOSE) {
			throw new BizError(t('disabledSend'), 403);
		}

		const policyIdentity = await storageQuotaService.selectMailPolicyIdentity(c, userId);
		const { user: userRow, role: roleRow } = policyIdentity;
		if (!userRow || Number(userRow.isDel) !== 0) {
			throw new BizError(t('notExistUser') || '用户不存在', 404);
		}

		// 权威状态拦截：被限制/封禁用户严禁外发或站内发信 (权威 D1 来源防御)
		if (Number(userRow.status) === 1) {
			throw new BizError(t('isBanUser') || '账号已被系统安全管控限制，已暂停发信能力', 403);
		}

		// 计算邮件总大小限制
		const isSuperAdmin = isAdminUser(c, userRow);
		if (!isSuperAdmin && !roleRow) throw new BizError('Sender role is unavailable', 403, 'send_policy_unavailable');
		const maxLimitMB = isSuperAdmin ? 100 : 25;
		const maxLimitBytes = maxLimitMB * 1024 * 1024;
		
		let totalSize = 0;
		if (text) totalSize += new Blob([text]).size;
		if (html) totalSize += new Blob([html]).size;
		
		imageDataList.forEach(img => {
			if (img.content) totalSize += (img.content.length * 3) / 4;
		});
		
		attachments.forEach(att => {
			if (att.content) totalSize += (att.content.length * 3) / 4;
		});

		if (totalSize > maxLimitBytes) {
			throw new BizError(t('emailSizeLimit', { msg: maxLimitMB + 'MB' }));
		}

		const allDomainNames = (domainList || []).map(value => String(value).replace(/^@/, '').toLowerCase());
		const allInternal = receiveEmail.every(address => allDomainNames.includes(emailUtils.getDomain(address).toLowerCase()));
		assertOutboundAllowed(c, receiveEmail, { domains: allInternal ? allDomainNames : [] });


		if (!isSuperAdmin) {

			// 检查附件发送权限 (如普通用户 / 普通用户 LV.0 仅支持纯文本，不允许发送附件)
			const hasAttachments = (attachments && attachments.length > 0) || (imageDataList && imageDataList.length > 0);
			if (hasAttachments && Number(roleRow.allowAttachment) === 0) {
				throw new BizError(t('visitorAttachmentBan'), 403);
			}

			// 发件被禁用 (如参观者)
			if (roleRow.sendType === 'ban') {
				throw new BizError(roleRow.roleCode === 'visitor' ? t('visitorSendBan') : t('bannedSend'), 403);
			}

			// 发件被禁用
			if (roleRow.sendType === 'internal' && !allInternal) {
				throw new BizError(t('onlyInternalSend'), 403);
			}

		}

		// Send-count limits are enforced atomically by reserveSendCount after
		// task replay, so ACCEPTED/UNKNOWN requests never consume quota again.
		const accountRow = await loadSenderAccount(c, accountId, userId);

		if (!isSuperAdmin) {
			//用户没有这个域名的使用权限
			if(!roleService.hasAvailDomainPerm(roleRow.availDomain, accountRow.email)) {
				throw new BizError(t('noDomainPermSend'),403)
			}

		}

		const domain = emailUtils.getDomain(accountRow.email);
		const resendToken = resendTokens[domain];
		const useCloudflareEmail = !!c.env.email;

		//如果接收方存在站外邮箱，又没有发信服务
		if (!useCloudflareEmail && !resendToken && !allInternal) {
			throw new BizError(t('noSendProvider'));
		}

		// Validate and decode before any provider call or send-count reservation.
		if (imageDataList.length > 10) throw new BizError(t('imageAttLimit'));
		// Inline parts already discovered in the HTML are re-attached as CID
		// images by toImageUrlHtml. Do not also send the original embed rows a
		// second time when forwarding a stored message.
		const embeddedKeys = new Set(imageDataList.map(item => item.key).filter(Boolean));
		const regularAttachments = attachments.filter(item => !item.key || !embeddedKeys.has(item.key));
		// Forwarding preserves the original MIME attachment set; user-authored
		// mail keeps the tighter compose limit at ten.
		if (regularAttachments.length > (forwarding ? 50 : 10)) throw new BizError(t('attLimit'));
		if (!name) name = emailUtils.getName(accountRow.email);

		let emailRow = { messageId: null };
		if (sendType === 'reply') {
			emailRow = await this.selectById(c, emailId, userId);
			if (!emailRow) throw new BizError(t('notExistEmailReply'));
		}

		const providerHtml = html;
		const attachmentItems = [...imageDataList, ...regularAttachments];
		const attachmentMeta = [];
		let attachmentBytes = 0;
		for (const [index, item] of attachmentItems.entries()) {
			const bytes = item.buff instanceof Uint8Array ? item.buff
				: item.buff ? new Uint8Array(item.buff) : new Uint8Array(await this.toAttachmentArrayBuffer(item) || 0);
			item.buff = bytes;
			attachmentBytes += bytes.byteLength;
			// Inline image filenames and CIDs are generated anew on every request.
			// The original HTML and image bytes identify the actual compose content.
			attachmentMeta.push({ filename: index < imageDataList.length ? '' : item.filename || '',
				mimeType: item.mimeType || item.contentType || (typeof item.type === 'string' ? item.type : ''),
				size: bytes.byteLength, hash: await mailSha256(bytes) });
		}
		if (attachmentMeta.length) {
			const largest = Math.max(...attachmentMeta.map(item => item.size));
			const sizeCheck = await storageQuotaService.checkAttachmentSizeLimit(c, userId, largest, policyIdentity);
			if (!sizeCheck.allowed) throw new BizError(sizeCheck.reason);
		}
		if (new Blob([text, providerHtml]).size + attachmentBytes > maxLimitBytes) {
			throw new BizError(t('emailSizeLimit', { msg: maxLimitMB + 'MB' }));
		}
		const contentHash = await mailSha256(JSON.stringify({ accountId, receiveEmail, name, sendType,
			emailId, subject: subject || '', text, content, attachments: attachmentMeta }));
		const buildArchive = async () => {
			for (const [index, item] of attachmentItems.entries()) {
				item.key = `attachments/out-${await mailSha256(`${userId}\n${accountId}\n${idempotencyKey}\n${index}\n${attachmentMeta[index].hash}`)}${fileUtils.getExtFileName(item.filename)}`;
			}
			const imageRows = imageDataList.map(item => ({ ...item,
				contentId: item.contentId ? `<${item.contentId.replace(/^<|>$/g, '')}>` : null }));
			const storedHtml = this.imgReplace(providerHtml, imageRows, r2Domain);
			const plainRecord = { sendEmail: accountRow.email, name, subject, content: storedHtml, text,
				accountId, userId, status: emailConst.status.SAVING, type: emailConst.type.SEND,
				recipient: JSON.stringify(receiveEmail.map(address => ({ address, name: '' }))),
				inReplyTo: sendType === 'reply' ? emailRow.messageId : '', relation: sendType === 'reply' ? emailRow.messageId : '' };
			let encryptedRecord = { ...plainRecord };
			if (emailCryptoUtils.shouldEncryptEmail(settingRow.allMailMode, plainRecord)) {
				encryptedRecord = await emailCryptoUtils.encryptEmailRecord(encryptedRecord, await emailCryptoUtils.getEmailRecordKey(c.env, userId));
			}
			assertMailRowSize(encryptedRecord);
			const bodyStorageBytes = ['subject', 'text', 'content', 'code'].reduce((total, field) =>
				total + new TextEncoder().encode(String(encryptedRecord[field] || '')).byteLength, 0);
			return { plainRecord, encryptedRecord, imageRows, reserveBytes: bodyStorageBytes + attachmentBytes };
		};
		const mailDb = getMailDb(c);
		let archive;
		const providerName = allInternal
			? 'local'
			: (useCloudflareEmail ? 'cloudflare' : (String(resendToken || '').startsWith('mailjet:') ? 'mailjet' : 'resend'));
		const prepared = await mailOutboundService.prepareOutboundTask(c, {
			userId, accountId, idempotencyKey, contentHash, claimOnInsert: true,
			payload: { recipients: receiveEmail, attachmentCount: attachmentItems.length,
				route: allInternal ? 'local' : 'external', providerName }
		}, async () => {
			archive = await buildArchive();
			const policy = await storageQuotaService.getDeliveryPolicy(c, userId, policyIdentity, settingRow);
			const quota = await userService.getDeliveryLimits(c, userId, policy);
			return { reservedBytes: archive.reserveBytes, maxStorageBytes: quota.maxStorageBytes, maxEmails: quota.maxEmails,
				bypassStorage: quota.bypassStorage, storageBlocked: quota.quotaStorageBlocked || quota.dbFull,
				explainQuotaFailure: async measured => {
					const reason = measured
						? storageQuotaService.storageRejectionReason(policy, measured.usedBytes, archive.reserveBytes)
						: (await storageQuotaService.checkQuotaAvailable(c, userId, archive.reserveBytes, policyIdentity)).reason;
					if (reason) throw new BizError(reason);
				} };
		});
		const readArchived = async (task, knownEmptyAttachments = false) => {
			const database = orm(c);
			const scope = and(eq(email.outboundTaskId, task.task_id), eq(email.userId, userId), eq(email.accountId, accountId));
			const rowQuery = database.select().from(email).where(scope);
			let row, attList = [];
			if (knownEmptyAttachments) {
				row = await rowQuery.get();
			} else {
				const attachmentsQuery = database.select().from(att).where(and(eq(att.type, attConst.type.ATT),
					eq(att.userId, userId), inArray(att.emailId, database.select({ id: email.emailId }).from(email).where(scope))));
				const [rows, files] = await database.batch([rowQuery, attachmentsQuery]);
				[row] = rows;
				attList = files;
			}
			if (!row) throw new BizError('The accepted send record requires reconciliation', 503, 'outbound_archive_missing');
			if (emailCryptoUtils.ENCRYPTED_FIELDS.some(field => String(row[field] || '').startsWith(emailCryptoUtils.CIPHER_PREFIX))) {
				row = await emailCryptoUtils.decryptEmailRecord(row, await emailCryptoUtils.getEmailRecordKey(c.env, userId, [row]));
			}
			if (task.provider === 'local' && row.status === emailConst.status.BOUNCED) {
				const status = await readSendStatus(c, userId, accountId, idempotencyKey);
				if (status.deliveryOutcome) row.deliveryOutcome = status.deliveryOutcome;
			}
			return [{ ...row, attList }];
		};
		if (prepared.task.state === 'ACCEPTED') return readArchived(prepared.task);
		if (prepared.task.provider !== (allInternal ? 'local' : 'external')) {
			throw new BizError('This request was prepared under a different delivery route', 409, 'outbound_route_changed');
		}
		if (prepared.task.state === 'FAILED') {
			if (prepared.task.provider === 'local') {
				const delivered = await mailDb.prepare("SELECT 1 FROM mail_local_delivery WHERE task_id=? AND state='DELIVERED' LIMIT 1")
					.bind(prepared.task.task_id).first();
				if (delivered) throw new BizError('Some recipients already received this send; manual reconciliation required', 409, 'local_delivery_partial');
			}
			await mailOutboundService.compensateSendCount(c, { taskId: prepared.task.task_id });
		}
		if (!prepared.created && allInternal) {
			try {
				if (await mailOutboundService.retryLocalOutbound(c, prepared.task.task_id)) return readArchived(prepared.task);
			} catch (_) {
				throw new BizError('Local delivery is pending under this request', 503, 'local_delivery_pending');
			}
		}
		const owned = prepared.leaseToken ? prepared : await mailOutboundService.claimPreparation(c, prepared.task.task_id);
		if (!owned.leaseToken) return readArchived(owned.task);
		const task = owned.task;
		const leaseToken = owned.leaseToken;
		let archived;
		let knownEmptyAttachments = false;
		let staged = { rows: [], uploaded: [] };
		const guard = () => mailTransactionGuard(c,
			"EXISTS(SELECT 1 FROM mail_outbound_task WHERE task_id=? AND state='PREPARED' AND lease_token=? AND lease_until>unixepoch())",
			[task.task_id, leaseToken]);
		try {
			archive ??= await buildArchive();
			if (!prepared.leaseToken) {
				archived = await orm(c).select({ emailId: email.emailId }).from(email)
					.where(and(eq(email.outboundTaskId, task.task_id), eq(email.userId, userId))).get();
			}
			const completeOnInsert = !archived && attachmentItems.length === 0;
			if (!archived) {
				const assertion = guard();
				const result = await mailDb.batch([assertion.before,
					prepareMailQuery(c, orm(c).insert(email).values({ ...archive.encryptedRecord, outboundTaskId: task.task_id })
						.returning({ emailId: email.emailId })),
					mailDb.prepare(`UPDATE mail_outbound_task SET reserved_bytes=?,reserved_count=0,
						email_id=CASE WHEN ? THEN (SELECT email_id FROM email WHERE outbound_task_id=?) ELSE email_id END
						WHERE task_id=? AND state='PREPARED' AND lease_token=?`)
						.bind(attachmentBytes, completeOnInsert ? 1 : 0, task.task_id, task.task_id, leaseToken), assertion.after]);
				archived = { emailId: result[1].results[0].email_id };
				knownEmptyAttachments = completeOnInsert;
			}
			if (!task.email_id && !completeOnInsert) {
				const sourceAttachments = attachmentItems.map((item, index) => ({ userId, accountId, emailId: archived.emailId,
					content: item.buff, size: item.buff.byteLength, filename: item.filename,
					mimeType: item.mimeType || item.type || 'application/octet-stream',
					key: item.key || '', type: index < imageDataList.length ? attConst.type.EMBED : attConst.type.ATT,
					contentId: index < imageDataList.length ? archive.imageRows[index].contentId : null }));
				for (const item of sourceAttachments) {
					if (!item.key) item.key = 'attachments/' + await fileUtils.getBuffHash(item.content) + fileUtils.getExtFileName(item.filename);
				}
				for (const item of sourceAttachments) {
					await mailDb.prepare(`INSERT OR IGNORE INTO object_deletion_queue(object_key,user_id,next_retry_at)
						VALUES (?,?,datetime('now','+1 hour'))`).bind(item.key, userId).run();
				}
				staged = await attService.stageInboundAtt(c, sourceAttachments);
				const assertion = guard();
				const statements = [assertion.before,
					mailDb.prepare('DELETE FROM attachments WHERE email_id=? AND user_id=?').bind(archived.emailId, userId),
					...buildBoundedInserts(rows => orm(c).insert(att).values(rows), staged.rows.map(row => ({ ...row, emailId: archived.emailId })))
						.map(query => prepareMailQuery(c, query)),
						mailDb.prepare("UPDATE mail_outbound_task SET email_id=?,reserved_bytes=0,reserved_count=0,updated_at=CURRENT_TIMESTAMP WHERE task_id=? AND state='PREPARED' AND lease_token=?")
							.bind(archived.emailId, task.task_id, leaseToken),
						...sourceAttachments.map(item => mailDb.prepare('DELETE FROM object_deletion_queue WHERE object_key=? AND user_id=?').bind(item.key, userId)),
						assertion.after];
				await mailDb.batch(statements);
			}
		} catch (cause) {
			await attService.cleanupUnreferencedObjects(c, staged.uploaded).catch(() => {});
			await mailOutboundService.releasePreparation(c, task.task_id, leaseToken).catch(() => {});
			throw cause;
		}
		try {
			// This gate runs before quota/dispatch. A policy rejection is known
			// not to have reached a provider and must leave a retryable PREPARED.
			if (!allInternal) assertOutboundAllowed(c, receiveEmail);
			await mailOutboundService.reserveSendCount(c, { taskId: task.task_id, userId, quantity: receiveEmail.length,
				maxCount: isSuperAdmin || roleRow.sendType === 'internal' ? 0 : Number(roleRow.sendCount || 0),
				daily: roleRow?.sendType === 'day' });
		} catch (cause) {
			await mailOutboundService.releasePreparation(c, task.task_id, leaseToken).catch(() => {});
			throw cause;
		}
		const isPlainSelfSend = allInternal && knownEmptyAttachments && receiveEmail.length === 1
			&& receiveEmail[0] === normalizeMailAddress(accountRow.email);
		let dispatch;
		try {
			dispatch = await mailOutboundService.claimOutboundTask(c, task.task_id, leaseToken,
				{ userId, senderAddress: accountRow.email, selfDelivery: isPlainSelfSend });
		} catch (cause) {
			// Compensate only while this lease still owns PREPARED. An ambiguous
			// SENDING commit or a replacement lease must retain its reservation.
			const failed = await mailDb.prepare("UPDATE mail_outbound_task SET state='FAILED',reserved_bytes=0,reserved_count=0,lease_until=0,last_error='Dispatch was not started' WHERE task_id=? AND state='PREPARED' AND lease_token=? AND NOT EXISTS (SELECT 1 FROM mail_local_delivery d WHERE d.task_id=mail_outbound_task.task_id) RETURNING task_id,email_id")
				.bind(task.task_id, leaseToken).first();
			if (failed) {
				// The archive row was created as SAVING. Leaving it there makes it
				// permanently invisible to retention and impossible for the user to
				// delete, because MUTABLE excludes SAVING.
				const emailId = failed.email_id || archived.emailId;
				if (emailId) {
					await mailDb.prepare('UPDATE email SET status=? WHERE email_id=? AND user_id=? AND status=?')
						.bind(emailConst.status.FAILED, emailId, userId, emailConst.status.SAVING).run();
				}
				await mailOutboundService.compensateSendCount(c, { taskId: task.task_id });
			}
			throw cause;
		}
		let providerId = null;
		try {
			if (allInternal) {
				const allAttachments = knownEmptyAttachments ? [] : await orm(c).select().from(att).where(eq(att.emailId, archived.emailId)).all();
				await this.HandleOnSiteEmail(c, receiveEmail, { ...archive.plainRecord, emailId: archived.emailId }, allAttachments,
					{ taskId: task.task_id, leaseToken, dispatchIdentity: dispatch.dispatchIdentity });
			} else {
				const providerParams = { name, accountEmail: accountRow.email, receiveEmail, subject, text, html: providerHtml,
					attachments: attachmentItems, sendType, messageId: emailRow.messageId,
					idempotencyKey: `mail-${task.task_id}` };
				const result = useCloudflareEmail ? await this.sendByCloudflareEmail(c, providerParams) : await this.sendByResend(resendToken, providerParams);
				if (result.error) {
					// Preserve an acceptance identifier even when the response also
					// reports an error/transport ambiguity. The catch path writes it
					// to the UNKNOWN task so reconciliation can query the provider
					// instead of leaving an unresolvable task behind.
					if (result.data?.id) providerId = result.data.id;
					const statusCode = Number(result.error.statusCode || result.error.status);
					// Transport, timeout, conflict and 5xx results do not establish
					// rejection. Keep UNKNOWN rather than inviting another send.
					const rejected = statusCode >= 400 && statusCode < 500 && ![408, 409, 425].includes(statusCode);
					if (!rejected || result.data?.id) throw new Error('Provider acceptance is unknown');
					const assertion = mailTransactionGuard(c,
						"EXISTS(SELECT 1 FROM mail_outbound_task WHERE task_id=? AND state='SENDING' AND lease_token=?)", [task.task_id, leaseToken]);
					await mailDb.batch([assertion.before,
						mailDb.prepare('UPDATE email SET status=? WHERE email_id=? AND user_id=? AND status=?')
							.bind(emailConst.status.FAILED, archived.emailId, userId, emailConst.status.SAVING),
						mailDb.prepare("UPDATE mail_outbound_task SET state='FAILED',reserved_bytes=0,reserved_count=0,lease_until=0,last_error='Provider rejected request' WHERE task_id=? AND state='SENDING' AND lease_token=?")
							.bind(task.task_id, leaseToken), assertion.after]);
					await mailOutboundService.compensateSendCount(c, { taskId: task.task_id });
					throw new BizError('The provider rejected this send request', 502, 'provider_rejected');
				}
				providerId = result.data?.id || null;
				if (!providerId) throw new Error('Provider did not return an acceptance identifier');
			}
		} catch (cause) {
			if (allInternal) {
				await mailOutboundService.releaseLocalDispatch(c, task.task_id, leaseToken);
				throw new BizError('Local delivery is pending under this request', 503, 'local_delivery_pending');
			}
			await mailOutboundService.markOutboundUnknown(c, { taskId: task.task_id, leaseToken, providerId }).catch(() => {});
			if (cause.errorCode === 'provider_rejected') throw cause;
			throw new BizError('Send result requires reconciliation; retrying this request will not dispatch again', 503, 'provider_unknown');
		}
		if (!allInternal) {
			try {
				const assertion = mailTransactionGuard(c,
					"EXISTS(SELECT 1 FROM mail_outbound_task WHERE task_id=? AND state='SENDING' AND lease_token=?)", [task.task_id, leaseToken]);
				await mailDb.batch([assertion.before,
					mailDb.prepare('UPDATE email SET status=CASE WHEN status=? THEN ? ELSE status END,resend_email_id=? WHERE email_id=? AND user_id=?')
						.bind(emailConst.status.SAVING, emailConst.status.SENT, providerId, archived.emailId, userId),
					mailDb.prepare("UPDATE mail_outbound_task SET state='ACCEPTED',provider_id=?,counted_day=date('now'),counted_recipients=?,reserved_bytes=0,reserved_count=0,lease_until=0,updated_at=CURRENT_TIMESTAMP WHERE task_id=? AND state='SENDING' AND lease_token=?")
						.bind(providerId, receiveEmail.length, task.task_id, leaseToken), assertion.after]);
			} catch (_) {
				// Dispatch may already be accepted. A local commit failure must
				// never invite a second message or return its send-count reservation.
				await mailOutboundService.markOutboundUnknown(c, { taskId: task.task_id, leaseToken, providerId }).catch(() => {});
				throw new BizError('Send was submitted but its archive needs reconciliation', 503, 'provider_unknown');
			}
		}
		if (providerId && !useCloudflareEmail) {
			await this.replayProviderEventsFromLedger(c, providerId).catch(() => {});
		}
		return readArchived(dispatch.task, knownEmptyAttachments);
	},

	async sendByCloudflareEmail(c, params) {
		const sendForm = {
			from: { email: params.accountEmail, name: params.name },
			to: [...params.receiveEmail],
			subject: params.subject
		};

		if (params.text) {
			sendForm.text = params.text;
		}

		if (params.html) {
			sendForm.html = params.html;
		}

		const attachments = await this.toCloudflareAttachments(params.attachments);
		if (attachments.length > 0) {
			sendForm.attachments = attachments;
		}

		if (params.sendType === 'reply' && params.messageId) {
			sendForm.headers = {
				'in-reply-to': params.messageId,
				'references': params.messageId
			};
		}

		const result = await c.env.email.send(sendForm);

		return {
			data: {
				id: result.messageId
			}
		};
	},

	async sendByResend(resendToken, params) {
		if (resendToken && resendToken.startsWith('mailjet:')) {
			return await this.sendByMailjet(resendToken, params);
		}

		const resend = new Resend(resendToken);

		const sendForm = {
			from: `${params.name} <${params.accountEmail}>`,
			to: [...params.receiveEmail],
			subject: params.subject,
			text: params.text,
			html: params.html,
			attachments: await this.toResendAttachments(params.attachments)
		};

		if (params.sendType === 'reply') {
			sendForm.headers = {
				'in-reply-to': params.messageId,
				'references': params.messageId
			};
		}

		return await resend.emails.send(sendForm, params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : undefined);
	},

	async sendByMailjet(mailjetToken, params) {
		const parts = String(mailjetToken || '').split(':');
		const apiKey = parts[1];
		const apiSecret = parts[2];

		if (parts.length !== 3 || !apiKey || !apiSecret) {
			throw new BizError('Mailjet 凭据配置无效 / Invalid Mailjet credential configuration');
		}

		const messages = [
			{
				From: {
					Email: params.accountEmail,
					Name: params.name
				},
				To: params.receiveEmail.map(email => ({ Email: email })),
				Subject: params.subject,
				TextPart: params.text,
				HTMLPart: params.html
			}
		];

		const attachments = await this.toResendAttachments(params.attachments);
		if (attachments && attachments.length > 0) {
			messages[0].Attachments = attachments.filter(item => !item.contentId).map(item => ({
				ContentType: item.contentType, Filename: item.filename, Base64Content: item.content
			}));
			messages[0].InlinedAttachments = attachments.filter(item => item.contentId).map(item => ({
				ContentType: item.contentType, Filename: item.filename, Base64Content: item.content,
				ContentID: item.contentId.replace(/^<|>$/g, '')
			}));
		}

		if (params.sendType === 'reply' && params.messageId) {
			messages[0].Headers = {
				'In-Reply-To': params.messageId,
				'References': params.messageId
			};
		}

		let response;
		try {
			response = await fetch('https://api.mailjet.com/v3.1/send', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Authorization': 'Basic ' + btoa(`${apiKey}:${apiSecret}`)
				},
				body: JSON.stringify({ Messages: messages }),
				signal: AbortSignal.timeout(15000)
			});
		} catch (err) {
			// 绝不回显请求头/凭据；仅保留可诊断的传输层错误类型
			throw new BizError(`Mailjet 请求失败 / Mailjet request failed: ${err.name || 'network_error'}`);
		}

		let result = {};
		try {
			result = await response.json();
		} catch (err) {
			result = {};
		}

		// 仅记录状态与消息数量，不记录收件人、正文或完整供应商响应
		safeLogger.info('mailjet_send_response', {
			status: response.status,
			messageCount: Array.isArray(result?.Messages) ? result.Messages.length : 0
		});

		if (!response.ok) {
			return { data: null, error: { statusCode: response.status, message: `Mailjet returned HTTP ${response.status}` } };
		}

		const messageId = result?.Messages?.[0]?.To?.[0]?.MessageID;
		if (!messageId) {
			return { data: null, error: { message: 'Mailjet 未返回有效 MessageID' } };
		}

		return {
			data: {
				id: String(messageId)
			},
			error: null
		};
	},

	async toCloudflareAttachments(attachments) {
		const arrayBufferAttachments = await this.toArrayBufferAttachments(attachments);

		return arrayBufferAttachments.map(attachment => {
			const item = {
				content: attachment.content,
				filename: attachment.filename,
				type: attachment.mimeType || attachment.contentType || attachment.type || 'application/octet-stream',
				disposition: attachment.contentId ? 'inline' : 'attachment'
			};

			if (attachment.contentId) {
				item.contentId = attachment.contentId.replace(/^<|>$/g, '');
			}

			return item;
		});
	},

	async toResendAttachments(attachments = []) {
		const result = [];

		for (const attachment of attachments) {
			const content = await this.toAttachmentBase64(attachment);
			if (!content) {
				continue;
			}

			result.push({
				...attachment,
				content,
				contentType: attachment.contentType || attachment.mimeType || attachment.type || 'application/octet-stream'
			});
		}

		return result;
	},

	async toArrayBufferAttachments(attachments = []) {
		const result = [];

		for (const attachment of attachments) {
			const content = await this.toAttachmentArrayBuffer(attachment);
			if (!content) {
				continue;
			}

			result.push({ ...attachment, content });
		}

		return result;
	},

	async toAttachmentBase64(attachment) {
		let content = attachment.content;

		if (!content) {
			return null;
		}

		if (typeof content === 'string') {
			if (content.startsWith('data:')) {
				content = content.split(',')[1] || content;
			}
			return content.replace(/\s+/g, '');
		}

		const arrayBuffer = await this.toAttachmentArrayBuffer(attachment);
		if (!arrayBuffer) {
			return null;
		}

		const bytes = new Uint8Array(arrayBuffer);
		let binary = '';

		for (let i = 0; i < bytes.length; i += 0x8000) {
			binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
		}

		return btoa(binary);
	},

	async toAttachmentArrayBuffer(attachment) {
		let content = attachment.content;

		if (!content) {
			return null;
		}

		if (content instanceof ArrayBuffer) {
			return content;
		}

		if (content instanceof Uint8Array) {
			return content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength);
		}

		if (typeof content === 'string') {
			if (content.startsWith('data:')) {
				content = content.split(',')[1] || content;
			}
			return fileUtils.base64ToUint8Array(content.replace(/\s+/g, '')).buffer;
		}

		return content;
	},

	async HandleOnSiteEmail(c, receiveEmail, sendEmailData, attList, outbound) {
		return deliverLocalMail(c, receiveEmail, sendEmailData, attList, outbound);
	},

	imgReplace(content, cidAttList, r2domain) {

		if (!content) {
			return ''
		}

		const { document } = parseHTML(content);

		const images = Array.from(document.querySelectorAll('img'));

		const useAtts = []

		for (const img of images) {

			const src = img.getAttribute('src');
			if (src && src.startsWith('cid:') && cidAttList) {

				const cid = src.replace(/^cid:/, '');
				const attCidIndex = cidAttList.findIndex(cidAtt => cidAtt.contentId.replace(/^<|>$/g, '') === cid);

				if (attCidIndex > -1) {
					const cidAtt = cidAttList[attCidIndex];
					img.setAttribute('src', '{{domain}}' + cidAtt.key);
					useAtts.push(cidAtt)
				}

			}

			r2domain = domainUtils.toOssDomain(r2domain)

			if (src && src.startsWith(r2domain + '/')) {
				img.setAttribute('src', src.replace(r2domain + '/', '{{domain}}'));
			}

		}

		useAtts.forEach(att => {
			att.type = attConst.type.EMBED
		})

		return document.toString();
	},

	// Resolve a user's preferred email language: profile KV binding -> admin default -> zh
	async resolveUserLang(c, userId, settingData = null) {
		try {
			const profileStr = await c.env.kv.get('USER_PROFILE_' + userId);
			if (profileStr) {
				const profile = JSON.parse(profileStr);
				if (profile && profile.lang) {
					return normalizeLangKey(profile.lang);
				}
			}
		} catch (e) {}
		if (!settingData) {
			try {
				settingData = await settingService.query(c);
			} catch (e) {}
		}
		return normalizeLangKey(settingData?.welcomeLang || settingData?.defaultLang || 'zh');
	},

	async deliverWelcomeEmailToUser(c, userId, accountId, userEmail, overrideData = null) {
		const settingData = await settingService.query(c);
		if (!overrideData?.repairMissing && !overrideData?.isBroadcast && settingData.welcomeAutoSend === 0) {
			return null;
		}

		if (!overrideData?.isBroadcast && !overrideData?.repairMissing && await hasWelcomeReceipt(c, userId)) return null;

		// 系统邮件默认必须为管理员发送的版本（不随收件人个人语言自动修改）
		const adminLang = normalizeLangKey(overrideData?.lang || settingData.welcomeLang || settingData.defaultLang || 'zh');
		let tplLang = adminLang;
		const fallbackTpl = getWelcomeTemplate(tplLang);

		let customTemplates = {};
		try {
			if (typeof settingData.welcomeTemplates === 'string') {
				customTemplates = JSON.parse(settingData.welcomeTemplates || '{}');
			} else if (typeof settingData.welcomeTemplates === 'object' && settingData.welcomeTemplates) {
				customTemplates = settingData.welcomeTemplates;
			}
		} catch (e) {}

		const langTpl = customTemplates[tplLang] || {};
		let subject = overrideData?.subject || langTpl.welcomeSubject || langTpl.subject || (tplLang === 'zh' ? settingData.welcomeSubject : '') || fallbackTpl.subject;
		const expireDays = overrideData?.expireDays !== undefined ? Number(overrideData.expireDays) : (Number(settingData.welcomeExpireDays) >= 0 ? Number(settingData.welcomeExpireDays) : 7);
		let text = overrideData?.text || langTpl.welcomeText || langTpl.text || (tplLang === 'zh' ? settingData.welcomeText : '');
		let rawContent = overrideData?.content || langTpl.welcomeContent || langTpl.content || (tplLang === 'zh' ? settingData.welcomeContent : '') || fallbackTpl.content;
		if (!text && rawContent) {
			text = emailUtils.htmlToText(rawContent);
		}
		if (!text) {
			const welcomeFallbackTextMap = {
				zh: '欢迎使用 Epocanvas Mail，开启您的私密、高效云端邮件体验！',
				'zh-Hant': '歡迎使用 Epocanvas Mail，開啟您的私密、高效雲端郵件體驗！',
				en: 'Welcome to Epocanvas Mail — enjoy a private, efficient cloud email experience!',
				fr: 'Bienvenue sur Epocanvas Mail — profitez d\'une expérience de messagerie cloud privée et efficace !',
				es: '¡Bienvenido a Epocanvas Mail! Disfruta de una experiencia de correo en la nube privada y eficiente.',
				nl: 'Welkom bij Epocanvas Mail — geniet van een privé- en efficiënte cloud-e-mailervaring!'
			};
			text = welcomeFallbackTextMap[tplLang] || welcomeFallbackTextMap.zh;
		}

		// Interpolate dynamic template placeholders ({{user_name}}, {{user_id}}, {{user_email}}, {{domain}}, {{current_date}})
		let userName = emailUtils.getName(userEmail) || (userEmail ? userEmail.split('@')[0] : getUserFallbackNameByLang(tplLang));
		try {
			const userEntity = (await import('../entity/user')).default;
			const userRow = await userOrm(c).select({ nickname: userEntity.nickname, email: userEntity.email }).from(userEntity).where(eq(userEntity.userId, userId)).get();
			if (userRow && userRow.nickname) {
				userName = userRow.nickname;
			}
		} catch (e) {}

		const domain = userEmail ? (userEmail.split('@')[1] || 'epomail.bond') : 'epomail.bond';
		const dateStr = formatDateByLang(tplLang);

		const interpolate = (str) => {
			if (!str || typeof str !== 'string') return str;
			return str
				.replace(/\{\{\s*user_name\s*\}\}/gi, userName)
				.replace(/\{\{\s*username\s*\}\}/gi, userName)
				.replace(/\{\{\s*user_id\s*\}\}/gi, String(userId))
				.replace(/\{\{\s*user_email\s*\}\}/gi, userEmail || '')
				.replace(/\{\{\s*domain\s*\}\}/gi, domain)
				.replace(/\{\{\s*current_date\s*\}\}/gi, dateStr)
				.replace(/\{\{\s*date\s*\}\}/gi, dateStr);
		};

		subject = interpolate(subject);
		const contentSnapshot = interpolate(rawContent);
		text = interpolate(text);

		const now = new Date().toISOString();
		const snoozedEndTime = expireDays > 0 ? new Date(Date.now() + expireDays * 86400000).toISOString() : null;

		let welcomeData = {
			isOfficial: 1,
			userId: userId,
			accountId: accountId,
			sendEmail: 'announcement@epocanvas.com',
			name: getSenderNameByLang(tplLang),
			subject: subject,
			content: contentSnapshot, // Immutable snapshot with interpolated user variables
			text: text,
			toEmail: userEmail,
			toName: userName,
			recipient: JSON.stringify([{ address: userEmail, name: userName }]),
			cc: '[]',
			bcc: '[]',
			inReplyTo: '',
			relation: '',
			messageId: `welcome.${crypto.randomUUID()}@epocanvas.com`,
			type: emailConst.type.RECEIVE,
			status: 0,
			unread: emailConst.unread.UNREAD,
			isDel: isDel.NORMAL,
			isSpam: 0,
			snoozedTime: now, // Automatically marked as Snoozed / 代办
			snoozedEndTime: snoozedEndTime,
			labels: JSON.stringify(['官方', '代办']),
			code: '',
			createTime: now
		};

		if (userId && emailCryptoUtils.shouldEncryptEmail(settingData?.allMailMode, welcomeData)) {
			const cryptoKey = await emailCryptoUtils.getEmailRecordKey(c.env, userId);
			welcomeData = await emailCryptoUtils.encryptEmailRecord(welcomeData, cryptoKey);
		}

		return persistWelcome(c, welcomeData, overrideData || {});
	},

	async ensureWelcomeEmailForUser(c, userId, userEmail = null, { repairMissing = false } = {}) {
		if (!Number.isSafeInteger(Number(userId)) || Number(userId) <= 0) return null;
		if (!repairMissing && await cachedWelcome(c, userId)) return null;
		const userEntity = (await import('../entity/user')).default;
		const owner = await userOrm(c).select({ email: userEntity.email }).from(userEntity)
			.where(and(eq(userEntity.userId, userId), eq(userEntity.status, 0), eq(userEntity.isDel, 0))).get();
		if (!owner) return null;
		const mailbox = await accountService.selectActiveForUser(c, userId, userEmail || owner.email);
		if (!mailbox) return null;

		const result = await this.deliverWelcomeEmailToUser(c, userId, mailbox.accountId, mailbox.email, { repairMissing });
		await this.ensureGlobalEmailForUser(c, userId, mailbox.email);
		await completeWelcomeChecks(c, userId);
		return result;
	},

	async deliverGlobalEmailToUser(c, userId, accountId, userEmail, options = {}, newUsersOnly = false) {
		const {
			subject,
			content,
			text,
			expireDays = 0,
			isStarred = 1,
			senderName,
			templates = null
		} = options;

		const settingData = await settingService.query(c);
		const now = new Date().toISOString();
		const snoozedEndTime = Number(expireDays) > 0 ? new Date(Date.now() + Number(expireDays) * 86400000).toISOString() : null;

		// 系统全域邮件默认必须为管理员发送的版本（不随收件人个人语言自动修改）
		const adminLang = normalizeLangKey(options?.lang || settingData.defaultLang || 'zh');
		const tplLang = adminLang;

		// 默认直接采用管理员撰写并发送的原始版本（无需按收件人语言修改），若未传递则采用管理员语言模板
		let tplSubject = subject;
		let tplContent = content;
		let tplText = text;
		if ((!tplSubject || !String(tplSubject).trim()) && templates && typeof templates === 'object' && templates[adminLang]) {
			const langTpl = templates[adminLang];
			if (langTpl.subject && String(langTpl.subject).trim()) tplSubject = langTpl.subject;
			if (langTpl.content && String(langTpl.content).trim()) tplContent = langTpl.content;
			if (langTpl.text && String(langTpl.text).trim()) tplText = langTpl.text;
		}
		if ((!tplSubject || !String(tplSubject).trim()) || (!tplContent || !String(tplContent).trim())) {
			const defTpl = getGlobalAnnouncementTemplate(adminLang);
			if (!tplSubject || !String(tplSubject).trim()) tplSubject = defTpl.subject;
			if (!tplContent || !String(tplContent).trim()) tplContent = defTpl.content;
		}

		let userName = emailUtils.getName(userEmail) || (userEmail ? userEmail.split('@')[0] : getUserFallbackNameByLang(tplLang));
		try {
			const userEntity = (await import('../entity/user')).default;
			const userRow = await userOrm(c).select({ nickname: userEntity.nickname, email: userEntity.email }).from(userEntity).where(eq(userEntity.userId, userId)).get();
			if (userRow && userRow.nickname) {
				userName = userRow.nickname;
			}
		} catch (e) {}

		const domain = userEmail ? (userEmail.split('@')[1] || 'epomail.bond') : 'epomail.bond';
		const dateStr = formatDateByLang(tplLang);

		const interpolate = (str) => {
			if (!str || typeof str !== 'string') return str;
			return str
				.replace(/\{\{\s*user_name\s*\}\}/gi, userName)
				.replace(/\{\{\s*username\s*\}\}/gi, userName)
				.replace(/\{\{\s*user_id\s*\}\}/gi, String(userId))
				.replace(/\{\{\s*user_email\s*\}\}/gi, userEmail || '')
				.replace(/\{\{\s*domain\s*\}\}/gi, domain)
				.replace(/\{\{\s*current_date\s*\}\}/gi, dateStr)
				.replace(/\{\{\s*date\s*\}\}/gi, dateStr);
		};

		const finalSubject = interpolate(tplSubject);
		const finalContent = interpolate(tplContent);
		const finalText = interpolate(tplText || emailUtils.htmlToText(tplContent));
		const resolvedSenderName = senderName || getSenderNameByLang(tplLang);

		let globalEmailData = {
			isOfficial: 1,
			userId: userId,
			accountId: accountId,
			sendEmail: 'announcement@epocanvas.com',
			name: resolvedSenderName,
			subject: finalSubject,
			content: finalContent,
			text: finalText,
			toEmail: userEmail,
			toName: userName,
			recipient: JSON.stringify([{ address: userEmail, name: userName }]),
			cc: '[]',
			bcc: '[]',
			inReplyTo: '',
			relation: '',
			messageId: `global.${crypto.randomUUID()}@epocanvas.com`,
			type: emailConst.type.RECEIVE,
			status: 0,
			unread: emailConst.unread.UNREAD,
			isDel: isDel.NORMAL,
			isSpam: 0,
			snoozedTime: snoozedEndTime ? now : null,
			snoozedEndTime: snoozedEndTime,
			labels: JSON.stringify(['全域公告', '官方']),
			code: '',
			createTime: now
		};

		if (userId && emailCryptoUtils.shouldEncryptEmail(settingData?.allMailMode, globalEmailData)) {
			const cryptoKey = await emailCryptoUtils.getEmailRecordKey(c.env, userId);
			globalEmailData = await emailCryptoUtils.encryptEmailRecord(globalEmailData, cryptoKey);
		}

		return persistGlobal(c, globalEmailData, options, isStarred, newUsersOnly);
	},

	async ensureGlobalEmailForUser(c, userId, userEmail = null) {
		if (!userId) return null;
		const current = await authoritativeCampaign(c, userId, null, true);
		if (!current) return null;
		const mailbox = await accountService.selectActiveForUser(c, userId, userEmail || current.email);
		if (!mailbox) return null;
		return this.deliverGlobalEmailToUser(c, userId, mailbox.accountId, mailbox.email, current.config, true);
	},

	async selectById(c, emailId, expectedUserId = null, includeDel = false) {
		const conditions = [
			eq(email.emailId, emailId)
		];
		if (!includeDel) {
			conditions.push(eq(email.isDel, isDel.NORMAL));
		}
		if (expectedUserId !== null && expectedUserId !== undefined) {
			conditions.push(eq(email.userId, expectedUserId));
		}
		let emailRow = await orm(c)
			.select({
				...email,
				hasFileAttachments,
				starId: star.starId
			})
			.from(email)
			.leftJoin(
				star,
				and(
					eq(star.emailId, email.emailId),
					eq(star.userId, expectedUserId || email.userId)
				)
			)
			.where(and(...conditions))
			.get();
		if (emailRow) {
			emailRow.isStar = emailRow.starId != null ? 1 : 0;
			if (emailRow.userId && hasEncryptedFields(emailRow)) {
				const cryptoKey = await emailCryptoUtils.getEmailRecordKey(c.env, emailRow.userId, [emailRow]);
				if (emailCryptoUtils.needsEmailRecordMigration(emailRow, cryptoKey)) {
					await emailKeyMigrationService.lazyReencryptEmailRow(c, emailRow, cryptoKey).catch(() => {});
				}
				emailRow = await emailCryptoUtils.decryptEmailRecord(emailRow, cryptoKey);
			}
			const isOfficial = isOfficialEmailRow(emailRow);
			if (isOfficial) {
				emailRow.isOfficial = 1;
				const settingData = await settingService.query(c);
				const welcomeContent = settingData.welcomeContent || DEFAULT_WELCOME_CONTENT;
				if (!emailRow.content && welcomeContent) {
					emailRow.content = welcomeContent;
				}
				if (emailRow.content && emailRow.content.includes('{{')) {
					const userName = emailRow.toName || (emailRow.toEmail ? emailRow.toEmail.split('@')[0] : '用户');
					const domain = emailRow.toEmail ? (emailRow.toEmail.split('@')[1] || 'epomail.bond') : 'epomail.bond';
					const dateStr = new Date(emailRow.createTime || Date.now()).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
					emailRow.content = emailRow.content
						.replace(/\{\{\s*user_name\s*\}\}/gi, userName)
						.replace(/\{\{\s*username\s*\}\}/gi, userName)
						.replace(/\{\{\s*user_id\s*\}\}/gi, String(emailRow.userId || ''))
						.replace(/\{\{\s*user_email\s*\}\}/gi, emailRow.toEmail || '')
						.replace(/\{\{\s*domain\s*\}\}/gi, domain)
						.replace(/\{\{\s*current_date\s*\}\}/gi, dateStr)
						.replace(/\{\{\s*date\s*\}\}/gi, dateStr);
				}
				emailRow.expireDays = settingData.welcomeExpireDays ?? 7;
			}
			await this.emailAddAtt(c, [emailRow]);
			emailRow.hash = await hashUtils.encodeEmailHash(emailRow.emailId, emailRow.userId, c.env.jwt_secret);
		}
		return emailRow;
	},

	async latest(c, params, userId) {
		const incremental = String(params.incremental) === '1';
		const legacy = !incremental && !params.keyword && !params.folder && params.type == null;
		const scope = await mailboxSearch(c, params, userId, legacy);
		if (!scope) return [];
		const { commonConditions, contentTerms, scanContent, settingData } = scope;
		const cursor = Number(params.emailId) || 0;
		commonConditions.push(gt(email.emailId, cursor));
		let list;
		if (scanContent) {
			({ list } = await this.searchEncryptedEmails(c, {
				commonConditions, contentTerms, timeSort: incremental, emailId: incremental ? cursor : Number.MAX_SAFE_INTEGER,
				size: 20, userId, countTotal: false, includeMarker: false
			}));
		} else {
			list = await mailboxRows(c, userId).where(and(...commonConditions))
				.orderBy(incremental ? asc(email.emailId) : desc(email.emailId)).limit(20).all();
			if (userId && list.some(hasEncryptedFields)) {
				const key = await emailCryptoUtils.getEmailRecordKey(c.env, userId, list);
				list = await emailCryptoUtils.decryptEmailList(list, key);
			}
		}
		// Read the nearest unseen IDs first, preserving newest-first wire order.
		if (incremental) list.reverse();
		await this.emailAddAtt(c, list);
		list.forEach(item => {
			item.isStar = item.starId != null ? 1 : 0;
			const isOfficial = isOfficialEmailRow(item);
			if (isOfficial) {
				item.isOfficial = 1;
				const welcomeContent = settingData.welcomeContent || DEFAULT_WELCOME_CONTENT;
				if (!item.content && welcomeContent) {
					item.content = welcomeContent;
				}
				item.expireDays = settingData.welcomeExpireDays ?? 7;
			}
		});

		await hashUtils.addEmailHashes(list, c.env.jwt_secret, () => userId);

		return list;
	},

	async physicsDelete(c, params) {
		return mailLifecycleService.deleteConfirmedMail(c, params.targets);
	},

	async physicsDeleteUserIds(c, userIds) {
		await attService.removeByUserIds(c, userIds);
		await orm(c).delete(email).where(inArray(email.userId, userIds)).run();
	},

	// 实体删除用户本人的邮件并级联清理附件与星标（手动彻底删除、90% 配额清理共用）
	async cascadeDeleteEmails(c, userId, emailIdList) {
		return mailLifecycleService.cascadeDeleteEmails(c, userId, emailIdList);
	},

	/**
	 * 第二轮修复：普通 email 记录的提供商事件投影守卫。
	 *
	 * 旧实现 updateEmailStatus 无条件覆盖 status，迟到的 delivered 事件会覆盖已记录的 bounced，
	 * 发送线程迟到的写回也可能回退已确认事实。
	 *
	 * 现行契约（基于 Resend 真实提供商事件语义，与 notification_outbox 状态机严格对齐，
	 * 不引入"任意大小顺序"的单值排序）：
	 * - sent/failed 只允许从在途状态 (RECEIVE/SAVING/SENT/DELAYED/NOONE) 落地，不得覆盖任何终态；
	 * - delayed 只允许从在途状态落地；
	 * - delivered 只允许从在途状态落地 —— 迟到的 delivered 不得覆盖 bounced/failed（原缺陷核心）；
	 * - bounced 是终端负面事实，允许修正在途状态与 delivered（与 Outbox delivered→dead_letter 语义一致）；
	 * - complained 是投递后滥用事实，除 canceled 外均可记录（与 Outbox 语义一致）；
	 * - 被守卫拦截但属于新事实的事件（如 bounced/failed/complained 撞上已记录的不同终态），
	 *   以时间戳事实行追加进 message，不覆盖既有事实，实现投递/退信/投诉事实分别留痕。
	 */
	async updateEmailStatus(c, params) {
		const { status, resendEmailId, message, eventId } = params;
		const st = emailConst.status;
		const terminalStates = [st.BOUNCED, st.FAILED, st.COMPLAINED, st.DELIVERED];
		const inFlightStates = [st.RECEIVE, st.SAVING, st.SENT, st.DELAYED, st.NOONE];

		const EVENT_TRANSITIONS = {
			[emailConst.status.SENT]: { from: inFlightStates, fact: false },
			[emailConst.status.DELAYED]: { from: [st.RECEIVE, st.SAVING, st.SENT, st.NOONE], fact: false },
			[emailConst.status.DELIVERED]: { from: inFlightStates, fact: false },
			[emailConst.status.BOUNCED]: { from: [...inFlightStates, st.DELIVERED], fact: true },
			[emailConst.status.FAILED]: { from: inFlightStates, fact: true },
			[emailConst.status.COMPLAINED]: { from: [...inFlightStates, ...terminalStates], fact: true }
		};

		const transition = EVENT_TRANSITIONS[status];
		if (!transition || !resendEmailId) {
			// 未知事件状态或不携带邮件标识：不落任何投影，交由调用方记录
			return null;
		}

		const guardedResult = await orm(c).update(email).set({
			status: status,
			...(message !== undefined && message !== null ? { message: message } : {})
		}).where(
			and(
				eq(email.resendEmailId, resendEmailId),
				inArray(email.status, transition.from)
			)
		).run();

		const changes = guardedResult?.meta?.changes ?? guardedResult?.changes ?? 0;

		// 守卫放行路径返回受影响行；被守卫拦截且属于新事实的事件，向 message 追加事实行留痕
		if (changes === 0 && transition.fact) {
			const factKey = eventId ? `provider-fact:${eventId}` : `provider-fact:${status}:${new Date().toISOString()}`;
			const factLine = `[${factKey}] event status=${status}${message ? ' detail=' + String(message).slice(0, 500) : ''}`;
			const existing = await orm(c).select({ emailId: email.emailId, message: email.message }).from(email)
				.where(eq(email.resendEmailId, resendEmailId)).get();
			if (existing && !(existing.message || '').includes(factKey)) {
				await orm(c).update(email).set({
					message: (existing.message ? existing.message + '\n' : '') + factLine
				}).where(eq(email.emailId, existing.emailId)).run();
			}
		}

		if (changes === 0) {
			return null;
		}
		return await orm(c).select().from(email).where(eq(email.resendEmailId, resendEmailId)).get();
	},

	/**
	 * 第二轮修复：发送线程迟到写回保护。
	 * 发信线程在 INSERT 普通邮件记录时携带初始 status=SENT；若提供商事件（bounced/failed/
	 * delivered 等）已先一步落账于 webhook_event 台账，这里按台账已确认事实重新投影，
	 * 避免"事件已处理 → 记录随后以 SENT 插入"造成的投影回退。
	 * 以现有守卫投影（updateEmailStatus）执行，天然幂等且不覆盖更强事实。
	 */
	async replayProviderEventsFromLedger(c, resendEmailId) {
		if (!resendEmailId) return null;
		let eventRows = [];
		try {
			const userDb = getUserDb(c) || c?.env?.db;
			if (!userDb) return null;
			const result = await userDb.prepare(`
				SELECT event_type FROM webhook_event
				WHERE provider = 'resend' AND resource_id = ?
				ORDER BY create_time ASC, event_id ASC
			`).bind(resendEmailId).all();
			eventRows = result?.results || [];
		} catch (e) {
			return null; // 台账不可用时保持原状，不做投机投影
		}

		const EVENT_TO_STATUS = {
			'email.sent': emailConst.status.SENT,
			'email.delivery_delayed': emailConst.status.DELAYED,
			'email.delivered': emailConst.status.DELIVERED,
			'email.bounced': emailConst.status.BOUNCED,
			'email.failed': emailConst.status.FAILED,
			'email.complained': emailConst.status.COMPLAINED
		};

		// 逐事件按台账顺序重放真实守卫投影（单调，不会回退）
		for (const row of eventRows) {
			const target = EVENT_TO_STATUS[row.event_type];
			if (!target) continue;
			try {
				await this.updateEmailStatus(c, {
					resendEmailId,
					status: target,
					message: row.event_type === 'email.bounced' ? 'Bounced (replayed from webhook ledger)' : null
				});
			} catch (_) {}
		}
		return eventRows.length;
	},

	/**
	 * Reconcile UNKNOWN outbound tasks that have a durable provider id.
	 *
	 * A provider acceptance that could not be written back locally used to stay
	 * UNKNOWN forever, keeping its send-count reservation and archive pending.
	 * Resend exposes GET /emails/:id, so a bounded maintenance pass can turn a
	 * confirmed provider fact into ACCEPTED/FAILED without ever re-dispatching.
	 * Tasks without a provider id remain UNKNOWN for administrator review.
	 */
	async reconcileUnknownOutbound(c, { limit = 20 } = {}) {
		const db = getMailDb(c);
		const bound = Math.max(1, Math.min(Number(limit) || 20, 20));
		// Provider queries are sequential; cap the total wall-clock budget so a
		// slow/unreachable provider cannot delay the rest of the cron chain.
		const deadline = Date.now() + 15000;
		// Cloudflare Email has no status lookup. Keep those tasks available for manual resolution.
		const candidates = await db.prepare(`SELECT task_id, account_id, provider_id, updated_at,
				CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.providerName') END AS provider_name
			FROM mail_outbound_task
			WHERE state='UNKNOWN' AND provider='external' AND provider_id <> '' AND provider_name IS NOT 'cloudflare'
				AND updated_at < datetime('now','-30 seconds')
			ORDER BY updated_at, rowid LIMIT ?`).bind(bound).all();
		const rows = candidates.results || [];
		if (rows.length === 0) return { checked: 0, accepted: 0, failed: 0, stoppedEarly: false };

		const settings = await settingService.query(c);
		let checked = 0;
		let accepted = 0;
		let failed = 0;
		let stoppedEarly = false;
		for (const row of rows) {
			if (Date.now() >= deadline) {
				stoppedEarly = true;
				break;
			}
			// Rotate only the row we actually attempt. Missing credentials, failed lookups
			// and worker restarts then leave older, unattempted tasks first in line.
			const claim = await db.prepare(`UPDATE mail_outbound_task SET updated_at=CURRENT_TIMESTAMP
				WHERE task_id=? AND state='UNKNOWN' AND provider='external' AND provider_id=? AND updated_at=?`)
				.bind(row.task_id, row.provider_id, row.updated_at).run();
			if (!claim.meta.changes) continue;
			const account = await accountService.selectById(c, row.account_id);
			const domain = emailUtils.getDomain(account?.email || '');
			const token = settings?.resendTokens?.[domain];
			if (!token) continue;
			const providerName = String(token).startsWith('mailjet:') ? 'mailjet' : 'resend';
			// A domain can switch providers while an earlier lookup is still pending.
			if (row.provider_name && row.provider_name !== providerName) continue;

			const accept = async (providerId, event) => {
				const status = ['delivered', 'opened', 'clicked'].includes(event) ? emailConst.status.DELIVERED : emailConst.status.SENT;
				const updated = await closeExternalUnknown(c, { taskId: row.task_id, providerId, state: 'ACCEPTED',
					reason: 'Reconciled from provider acceptance', status, fromStatuses: [emailConst.status.SAVING] });
				if (!updated) return;
				accepted++;
				if (event !== 'delivered') {
					await this.replayProviderEventsFromLedger(c, providerId).catch(() => {});
				}
			};
			const fail = async (providerId, emailStatus, reason) => {
				const updated = await closeExternalUnknown(c, { taskId: row.task_id, providerId, state: 'FAILED',
					reason: String(reason).slice(0, 500), status: emailStatus,
					fromStatuses: [emailConst.status.SAVING, emailConst.status.SENT, emailConst.status.DELAYED] });
				if (!updated) return;
				failed++;
				await mailOutboundService.compensateSendCount(c, { taskId: row.task_id }).catch(() => {});
			};

			if (providerName === 'mailjet') {
				const parts = String(token).split(':');
				if (parts.length !== 3 || !parts[1] || !parts[2]) continue;
				checked++;
				let response;
				try {
					response = await fetch(`https://api.mailjet.com/v3/REST/message/${encodeURIComponent(row.provider_id)}`, {
						headers: { Authorization: 'Basic ' + btoa(`${parts[1]}:${parts[2]}`) },
						signal: AbortSignal.timeout(5000)
					});
				} catch (_) {
					continue;
				}
				if (!response.ok) continue;
				const data = await response.json().catch(() => null);
				const status = String(data?.Data?.[0]?.Status || '').toLowerCase();
				if (['sent', 'queued', 'opened', 'clicked', 'delivered'].includes(status)) {
					await accept(row.provider_id, status);
				} else if (['bounced', 'hardbounced', 'blocked', 'spam', 'error'].includes(status)) {
					const emailStatus = status === 'bounced' || status === 'hardbounced'
						? emailConst.status.BOUNCED
						: status === 'spam' ? emailConst.status.COMPLAINED : emailConst.status.FAILED;
					await fail(row.provider_id, emailStatus, `Mailjet reported ${status}`);
				}
				continue;
			}

			checked++;
			let response;
			try {
				response = await fetch(`https://api.resend.com/emails/${encodeURIComponent(row.provider_id)}`, {
					headers: { Authorization: `Bearer ${String(token)}` },
					signal: AbortSignal.timeout(5000)
				});
			} catch (_) {
				continue;
			}
			if (!response.ok) continue;
			const data = await response.json().catch(() => null);
			const event = String(data?.last_event || data?.status || '').toLowerCase();
			if (!event) continue;

			if (['sent', 'delivery_delayed', 'delivered'].includes(event)) {
				await accept(row.provider_id, event);
				continue;
			}

			if (['bounced', 'complained', 'failed'].includes(event)) {
				const emailStatus = event === 'bounced' ? emailConst.status.BOUNCED
					: event === 'complained' ? emailConst.status.COMPLAINED : emailConst.status.FAILED;
				await fail(row.provider_id, emailStatus, `Provider reported ${event}`);
			}
		}
		return { checked, accepted, failed, stoppedEarly };
	},

	async listUnknownOutbound(c, { limit = 50 } = {}) {
		const bound = Math.max(1, Math.min(Number(limit) || 50, 100));
		const result = await getMailDb(c).prepare(`SELECT task_id, user_id, account_id, provider_id,
			reserved_bytes, reserved_count, last_error, created_at AS create_time, updated_at
			FROM mail_outbound_task WHERE state='UNKNOWN' AND provider='external' ORDER BY updated_at ASC LIMIT ?`).bind(bound).all();
		return result.results || [];
	},

	/**
	 * Administrator resolution of an UNKNOWN task after checking the provider.
	 * ACCEPTED confirms delivery and keeps the consumed send-count reservation;
	 * FAILED is only valid for a confirmed provider rejection and compensates it.
	 */
	async resolveUnknownOutbound(c, { taskId, state, note = '' } = {}) {
		const target = String(state || '').toUpperCase();
		if (!['ACCEPTED', 'FAILED'].includes(target)) {
			throw new BizError('Unknown resolution state', 400, 'invalid_outbound_resolution');
		}
		if (typeof taskId !== 'string' || !taskId.trim()) {
			throw new BizError('Missing outbound task id', 400, 'invalid_outbound_resolution');
		}
		const reason = `Administrator resolved ${target}${note ? `: ${String(note).slice(0, 300)}` : ''}`;
		const updated = await closeExternalUnknown(c, { taskId: taskId.trim(), state: target, reason,
			status: target === 'ACCEPTED' ? emailConst.status.SENT : emailConst.status.FAILED, fromStatuses: [emailConst.status.SAVING] });
		if (!updated) throw new BizError('External task is not UNKNOWN or was already resolved', 409, 'outbound_task_state_changed');
		if (target === 'FAILED') {
			await mailOutboundService.compensateSendCount(c, { taskId: taskId.trim() });
		}
		return { taskId: taskId.trim(), state: target, emailId: updated.email_id || null };
	},

	async selectUserEmailCountList(c, userIds, type, del = isDel.NORMAL) {
		if (!userIds || userIds.length === 0) {
			return [];
		}
		const result = await orm(c)
			.select({
				userId: email.userId,
				count: count(email.emailId)
			})
			.from(email)
			.where(and(
				inArray(email.userId, userIds),
				eq(email.type, type),
				eq(email.isDel, del),
				ne(email.status, emailConst.status.SAVING),
			))
			.groupBy(email.userId);
		return result;
	},

	async allList(c, params) {
		const emptyMarker = { emailId: 0, accountId: 0, userId: 0 };
		const conditions = await adminMailConditions(c, params);
		if (!conditions) return { list: [], total: 0, latestEmail: emptyMarker };
		const emailId = Number(params.emailId) || 0;
		const ascending = Number(params.timeSort) === 1;
		const cursor = emailId ? (ascending ? gt(email.emailId, emailId) : lt(email.emailId, emailId)) : undefined;
		const queries = [
			orm(c).select().from(email).where(and(...conditions, cursor))
				.orderBy(ascending ? asc(email.emailId) : desc(email.emailId)).limit(pageSize(params.size)),
			orm(c).select({ total: count() }).from(email).where(and(...conditions))
		];
		if (emailId || ascending) queries.push(orm(c).select().from(email)
			.where(and(...conditions)).orderBy(desc(email.emailId)).limit(1));
		const [list, totals, markers] = await orm(c).batch(queries);
		const latestEmail = mailMarker((markers || list)[0]) || emptyMarker;
		await addAdminOwners(c, list);
		await this.emailAddAtt(c, list);
		await hashUtils.addEmailHashes(list, c.env.jwt_secret, item => item.userId || 0);
		return { list, total: totals[0].total, latestEmail };
	},

	async allEmailLatest(c, params) {
		const incremental = String(params.incremental) === '1';
		// Older callers without a query poll received mail only.
		const filters = params.type || params.userEmail || params.accountEmail || params.keyword || params.name || params.subject;
		const conditions = await adminMailConditions(c, filters ? params : { ...params, type: 'receive' });
		if (!conditions) return [];
		const list = await orm(c).select().from(email)
			.where(and(...conditions, gt(email.emailId, Number(params.emailId) || 0)))
			.orderBy(incremental ? asc(email.emailId) : desc(email.emailId)).limit(20).all();
		if (incremental) list.reverse();
		await addAdminOwners(c, list);
		await this.emailAddAtt(c, list);
		return list;
	},

	async emailAddAtt(c, list) {
		const emailIds = list.filter(row => row.hasFileAttachments !== 0).map(row => row.emailId);
		const attachments = emailIds.length ? await attService.selectByEmailIds(c, emailIds) : [];
		const byEmail = new Map();
		for (const row of attachments) {
			if (!byEmail.has(row.emailId)) byEmail.set(row.emailId, []);
			byEmail.get(row.emailId).push(row);
		}
		for (const row of list) {
			delete row.hasFileAttachments;
			row.attList = byEmail.get(row.emailId) || [];
		}
	},

	async restoreByUserId(c, userId) {
		let after = 0;
		while (true) {
			const rows = await getMailDb(c).prepare(`SELECT email_id FROM email
				WHERE user_id=? AND is_del=1 AND email_id>? ORDER BY email_id LIMIT 100`).bind(userId, after).all();
			if (!rows.results?.length) return;
			await mailLifecycleService.restoreMail(c, { emailIds: rows.results.map(row => row.email_id) }, userId);
			after = rows.results.at(-1).email_id;
		}
	},

	async completeReceive(c, status, emailId, delStatus) {
		return await orm(c).update(email).set({
			isDel: delStatus !== undefined ? delStatus : isDel.NORMAL,
			status: status
		}).where(eq(email.emailId, emailId)).returning().get();
	},

	async completeReceiveAll(c) {
		const mailDb = getMailDb(c);
		await mailDb.prepare(`UPDATE email as e SET status = ${emailConst.status.RECEIVE} WHERE status = ${emailConst.status.SAVING}
			AND receive_claim_key IS NULL AND outbound_task_id IS NULL
			AND EXISTS (SELECT 1 FROM account WHERE account_id = e.account_id)`).run();
		await mailDb.prepare(`UPDATE email as e SET status = ${emailConst.status.NOONE} WHERE status = ${emailConst.status.SAVING}
			AND receive_claim_key IS NULL AND outbound_task_id IS NULL
			AND NOT EXISTS (SELECT 1 FROM account WHERE account_id = e.account_id)`).run();
	},

	async previewBatchDelete(c, params) {
		const { sendName, sendEmail, toEmail, subject, startTime, endTime, type } = params;
		const conditions = [];
		for (const [column, value] of [[email.name, sendName], [email.subject, subject], [email.sendEmail, sendEmail], [email.toEmail, toEmail]]) {
			if (!value) continue;
			// An underscore in a mailbox is literal, not permission to match another owner.
			const position = sql`instr(lower(${column}), lower(${value}))`;
			if (type === 'include') conditions.push(sql`${position} > 0`);
			else if (type === 'left') conditions.push(sql`${position} = 1`);
			else conditions.push(sql`${column} = ${value} COLLATE NOCASE`);
		}
		if (startTime && endTime) {
			conditions.push(gte(email.createTime, startTime), lt(email.createTime, endTime));
		}
		if (!conditions.length) return [];
		conditions.push(adminMailVisibility((await settingService.query(c))?.allMailMode));

		// Do not expose message bodies or re-run a filter when the user confirms.
		const targets = await orm(c).select({
			emailId: email.emailId, userId: email.userId, accountId: email.accountId, accountEmail: account.email
		}).from(email).leftJoin(account, and(eq(email.accountId, account.accountId), eq(email.userId, account.userId)))
			.where(and(...conditions)).orderBy(desc(email.emailId)).limit(MAIL_LIFECYCLE_LIMITS.adminTargets + 1).all();
		if (targets.length > MAIL_LIFECYCLE_LIMITS.adminTargets) {
			throw new BizError('Too many selected emails', 400, 'mail_lifecycle_selection_limit');
		}
		return targets;
	},

	async read(c, params, userId) {
		const { emailIds, unread } = params;
		const unreadValue = unread !== undefined ? Number(unread) : emailConst.unread.READ;
		const emailIdList = (Array.isArray(emailIds) ? emailIds.map(Number) : String(emailIds || '').split(',').map(Number))
			.filter(id => Number.isInteger(id) && id > 0);
		if (emailIdList.length === 0) return;
		await orm(c).update(email).set({ unread: unreadValue }).where(and(eq(email.userId, userId), inArray(email.emailId, emailIdList))).run();
	},

	async searchSuggestions(c, params, userId) {
		const { query, type, accountId } = params;
		if (!query || query.length < 1) return [];

		const searchPattern = `%${query}%`;
		const conditionList = [eq(email.userId, userId)];
		if (accountId && accountId > 0) {
			conditionList.push(eq(email.accountId, Number(accountId)));
		}

		let results = [];
		const isFrom = ['from', 'sender_address_includes'].includes(type);
		const isTo = ['to', 'recipient_address_includes', 'email_received_for_others'].includes(type);
		const isSubject = ['subject_include', 'subject_or_body_include'].includes(type);

		if (isFrom) {
			conditionList.push(like(email.sendEmail, searchPattern));
			const list = await orm(c).select({ value: email.sendEmail }).from(email)
				.where(and(...conditionList))
				.groupBy(email.sendEmail)
				.limit(15);
			
			const extracted = list.map(item => {
				const match = (item.value || '').match(/<([^>]+)>/);
				let emailStr = match ? match[1].trim() : (item.value || '').trim();
				if (type === 'sender_address_includes') {
					const parts = emailStr.split('@');
					if (parts.length > 1) emailStr = parts[1];
				}
				return emailStr;
			});
			results = [...new Set(extracted)].filter(v => v.toLowerCase().includes(query.toLowerCase()));
		} else if (isTo) {
			conditionList.push(like(email.toEmail, searchPattern));
			const list = await orm(c).select({ value: email.toEmail }).from(email)
				.where(and(...conditionList))
				.groupBy(email.toEmail)
				.limit(15);
				
			const extracted = list.map(item => {
				const match = (item.value || '').match(/<([^>]+)>/);
				let emailStr = match ? match[1].trim() : (item.value || '').trim();
				if (type === 'recipient_address_includes') {
					const parts = emailStr.split('@');
					if (parts.length > 1) emailStr = parts[1];
				}
				return emailStr;
			});
			results = [...new Set(extracted)].filter(v => v.toLowerCase().includes(query.toLowerCase()));
		} else if (isSubject) {
			const prefix = emailCryptoUtils.CIPHER_PREFIX;
			const needle = query.toLowerCase();
			const asciiQuery = /^[\x00-\x7f]+$/.test(query);
			let folded = sql`lower(${email.subject})`;
			// SQLite folds ASCII. These two Unicode lowercase mappings can produce
			// ASCII characters and matter even for an entirely ASCII search term.
			if (needle.includes('k')) folded = sql`replace(${folded}, 'K', 'k')`;
			if (needle.includes('i')) folded = sql`replace(${folded}, 'İ', 'i̇')`;
			const encrypted = sql`substr(${email.subject}, 1, ${prefix.length}) = ${prefix}`;
			const plainMatch = sql`instr(${folded}, ${needle}) > 0`;
			const plain = await orm(c).selectDistinct({ value: email.subject }).from(email)
				.where(and(...conditionList, sql`NOT (${encrypted})`, plainMatch)).limit(15).all();
			const matches = new Set(plain.map(row => row.value).filter(value => value.toLowerCase().includes(needle)));
			if (matches.size === 15) return [...matches];

			// Only ciphertext and Unicode values which SQLite cannot compare need
			// the bounded Worker scan. Common plaintext suggestions return above.
			const candidates = asciiQuery ? encrypted : or(encrypted,
				and(sql`length(${email.subject}) <> length(CAST(${email.subject} AS BLOB))`, sql`NOT (${plainMatch})`));
			let cryptoKey;
			let after = 0;
			let scanned = 0;
			while (matches.size < 15) {
				const rows = await orm(c).select({ id: email.emailId, value: email.subject }).from(email)
					.where(and(...conditionList, gt(email.emailId, after), candidates))
					.orderBy(asc(email.emailId)).limit(ENCRYPTED_SEARCH_BATCH).all();
				if (!rows.length) break;
				if (scanned + rows.length > ENCRYPTED_SEARCH_MAX_ROWS) {
					throw new BizError('Search is too broad; narrow the filters', 400, 'search_too_broad');
				}
				if (userId && !cryptoKey && rows.some(row => row.value.startsWith(prefix))) {
					cryptoKey = await emailCryptoUtils.getUserEmailCryptoKey(c.env, userId);
				}
				const values = await Promise.all(rows.map(row => row.value.startsWith(prefix) && cryptoKey
					? emailCryptoUtils.decryptText(row.value, cryptoKey) : row.value));
				for (const value of values) {
					if (value && !value.startsWith(prefix) && value.toLowerCase().includes(needle)) matches.add(value);
					if (matches.size === 15) break;
				}
				scanned += rows.length;
				after = rows.at(-1).id;
				if (rows.length < ENCRYPTED_SEARCH_BATCH) break;
			}
			results = [...matches];
		}

		return results;
	},

	async getSidebarStats(c, userId) {
		const mailDb = getMailDb(c);
		const counts = mailDb.prepare(`
			SELECT 
				SUM(CASE WHEN is_del = 0 AND is_spam = 0 AND (snoozed_time IS NULL OR is_official = 1) AND type = 0 AND unread = 0 THEN 1 ELSE 0 END) as inboxUnread,
				SUM(CASE WHEN is_del = 0 AND is_spam = 0 AND snoozed_time IS NULL AND type = 1 AND status = 6 AND unread = 0 THEN 1 ELSE 0 END) as draftUnread,
				SUM(CASE WHEN is_del = 0 AND is_spam = 0 AND snoozed_time IS NULL AND type = 1 AND status != 6 AND unread = 0 THEN 1 ELSE 0 END) as sentUnread,
				SUM(CASE WHEN is_del = 0 AND is_spam = 1 AND unread = 0 THEN 1 ELSE 0 END) as spamUnread,
				SUM(CASE WHEN is_del = 0 AND is_spam = 1 AND unread = 1 THEN 1 ELSE 0 END) as spamRead,
				SUM(CASE WHEN is_del = 1 AND unread = 0 THEN 1 ELSE 0 END) as trashUnread,
				SUM(CASE WHEN is_del = 1 AND unread = 1 THEN 1 ELSE 0 END) as trashRead,
				SUM(CASE WHEN is_del = 0 AND snoozed_time IS NOT NULL AND (snoozed_end_time IS NULL OR datetime(snoozed_end_time) <= datetime('now')) THEN 1 ELSE 0 END) as snoozedUrgent,
				SUM(CASE WHEN is_del = 0 AND snoozed_time IS NOT NULL AND snoozed_end_time IS NOT NULL AND datetime(snoozed_end_time) > datetime('now') THEN 1 ELSE 0 END) as snoozedWaiting,
				SUM(CASE WHEN is_del = 0 AND unread = 0 THEN 1 ELSE 0 END) as allUnread
			FROM email
			WHERE user_id = ?
		`).bind(userId);

		const labelsQuery = mailDb.prepare(`
			SELECT labels, unread, count(*) AS messages FROM email
			WHERE user_id = ? AND is_del = 0 AND labels != '[]' AND labels IS NOT NULL
			GROUP BY labels, unread
		`).bind(userId);
		const [stats, labelEmails] = await mailDb.batch([counts, labelsQuery]);

		const labelStats = Object.create(null);
		if (labelEmails && labelEmails.results) {
			for (const row of labelEmails.results) {
				try {
					const labels = JSON.parse(row.labels);
					for (const lbl of labels) {
						if (!labelStats[lbl]) {
							labelStats[lbl] = { unread: 0, read: 0 };
						}
						if (row.unread === 0) {
							labelStats[lbl].unread += row.messages;
						} else {
							labelStats[lbl].read += row.messages;
						}
					}
				} catch (e) {}
			}
		}

		return {
			...stats.results[0],
			labelStats
		};
	},

	async getAnalytics(c, userId) {
		const result = {
			totalProcessed: 0,
			totalIntercepted: 0,
			interceptRate: '0%',
			trend: [],
			topRules: []
		};
		try {
			// Bug Fix #3: Use reliable count via .all() to avoid ambiguous column name
			const countRows = await orm(c).select({ cnt: sql`count(*) as cnt` }).from(email).where(eq(email.userId, userId)).all();
			result.totalProcessed = countRows && countRows[0] ? (countRows[0].cnt || 0) : 0;

			const allEmails = await orm(c).select({ createTime: email.createTime, labels: email.labels, isSpam: email.isSpam })
				.from(email).where(eq(email.userId, userId)).all();
				
			const trendMap = {};
			const ruleMap = {};
			const now = new Date();
			for (let i = 6; i >= 0; i--) {
				const d = new Date(now);
				d.setDate(d.getDate() - i);
				const dateStr = d.toISOString().split('T')[0];
				trendMap[dateStr] = 0;
			}
			
			let totalIntercepted = 0;
			allEmails.forEach(e => {
				// Bug Fix #2: SQLite CURRENT_TIMESTAMP is "YYYY-MM-DD HH:MM:SS" (no T).
				// new Date("2026-08-15 10:00:00") is Invalid Date in V8. Replace space with T.
				const rawTime = e.createTime ? String(e.createTime).replace(' ', 'T') : '';
				const dateObj = rawTime ? new Date(rawTime) : new Date();
				const dateStr = dateObj.toISOString().split('T')[0];
				
				let intercepted = false;
				if (e.isSpam === 1) intercepted = true;
				let labs = [];
				if (e.labels) {
					try {
						labs = JSON.parse(e.labels);
						if (Array.isArray(labs)) {
							if (labs.includes('推销') || labs.includes('垃圾')) intercepted = true;
							labs.forEach(l => {
								if (l !== '收件箱') {
									ruleMap[l] = (ruleMap[l] || 0) + 1;
								}
							});
						}
					} catch(err) {}
				}
				
				if (intercepted) totalIntercepted++;
				if (intercepted && trendMap[dateStr] !== undefined) {
					trendMap[dateStr]++;
				}
			});
			
			result.totalIntercepted = totalIntercepted;
			if (result.totalProcessed > 0) {
				result.interceptRate = ((result.totalIntercepted / result.totalProcessed) * 100).toFixed(1) + '%';
			}
			
			let maxTrend = 0;
			for (const k in trendMap) {
				if (trendMap[k] > maxTrend) maxTrend = trendMap[k];
			}
			
			for (const date in trendMap) {
				const count = trendMap[date];
				const label = date.substring(5);
				result.trend.push({
					date,
					label,
					count,
					percent: maxTrend === 0 ? 0 : Math.max(2, (count / maxTrend) * 100)
				});
			}
			
			let maxRule = 0;
			for (const k in ruleMap) {
				if (ruleMap[k] > maxRule) maxRule = ruleMap[k];
			}
			
			result.topRules = Object.keys(ruleMap).map(name => {
				return {
					name,
					count: ruleMap[name],
					percent: maxRule === 0 ? 0 : (ruleMap[name] / maxRule) * 100
				};
			}).sort((a,b) => b.count - a.count).slice(0, 5);
			
		} catch (e) {
			safeLogger.error('email_analytics_failed', { error: e });
		}
		return result;
	}
};

export default emailService;
