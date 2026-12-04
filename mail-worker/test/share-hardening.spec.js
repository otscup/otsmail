import { describe, expect, it } from 'vitest';
import { assertShareHardeningTables, isMissingShareHardeningTable } from '../src/service/share-service';

function ctxWithTables(names) {
	return {
		env: {
			db: {
				prepare() {
					return {
						async all() {
							return { results: names.map(name => ({ name })) };
						}
					};
				}
			}
		}
	};
}

describe('share hardening migration guard', () => {
	it('passes when both hardening tables exist', async () => {
		await expect(assertShareHardeningTables(ctxWithTables(['share_rate', 'share_unlock_nonce'])))
			.resolves.toBeUndefined();
	});

	it('throws 503 when share_rate is missing', async () => {
		await expect(assertShareHardeningTables(ctxWithTables(['share_unlock_nonce'])))
			.rejects.toMatchObject({ code: 503 });
	});

	it('throws 503 when share_unlock_nonce is missing', async () => {
		await expect(assertShareHardeningTables(ctxWithTables(['share_rate'])))
			.rejects.toMatchObject({ code: 503 });
	});

	it('throws 503 when the table probe itself fails', async () => {
		const c = { env: { db: { prepare() { return { all: async () => { throw new Error('d1 down'); } }; } } } };
		await expect(assertShareHardeningTables(c)).rejects.toMatchObject({ code: 503 });
	});

	it('recognizes missing-table errors for the hardening tables', () => {
		expect(isMissingShareHardeningTable(new Error('D1_ERROR: no such table: share_rate'))).toBe(true);
		expect(isMissingShareHardeningTable(new Error('no such table: share_unlock_nonce'))).toBe(true);
		expect(isMissingShareHardeningTable(new Error('no such table: task_lease'))).toBe(true);
		expect(isMissingShareHardeningTable(new Error('D1_ERROR: disk I/O error'))).toBe(false);
	});
});
