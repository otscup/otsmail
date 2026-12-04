import { describe, expect, it } from 'vitest';
import fileService from '../src/service/file-service';

const MAX_FILES = 1000;
const MAX_BYTES = 1024 * 1024 * 1024;

function ctxWithUsage(usage) {
	return {
		env: {
			db: {
				prepare() {
					return {
						bind() {
							return { first: async () => usage };
						}
					};
				}
			}
		}
	};
}

describe('file cabinet per-user quota', () => {
	it('rejects upload when the file count limit is reached', async () => {
		const c = ctxWithUsage({ fileCount: MAX_FILES, totalBytes: 0 });
		await expect(fileService.upload(c, { filename: 'a.txt', content: 'YQ==' }, 7))
			.rejects.toMatchObject({ code: 413 });
	});

	it('rejects upload when total bytes would exceed the limit', async () => {
		const c = ctxWithUsage({ fileCount: 1, totalBytes: MAX_BYTES });
		await expect(fileService.upload(c, { filename: 'a.txt', content: 'YQ==' }, 7))
			.rejects.toMatchObject({ code: 413 });
	});

	it('reports usage with the configured limits', async () => {
		const c = ctxWithUsage({ fileCount: 3, totalBytes: 4096 });
		await expect(fileService.usage(c, 7)).resolves.toEqual({
			fileCount: 3,
			totalBytes: 4096,
			maxFiles: MAX_FILES,
			maxTotalBytes: MAX_BYTES
		});
	});
});
