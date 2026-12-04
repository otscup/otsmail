import Compressor from "compressorjs";

export function getExtName(fileName) {
    const index = fileName.lastIndexOf('.')
    return index !== -1 ? fileName.slice(index + 1).toLowerCase() : ''
}

export function formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    const size = (bytes / Math.pow(k, i)).toFixed(2);
    return `${size} ${units[i]}`;
}

export function fileToBase64(file, type = false) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => {
            if (type) {
                const base64 = reader.result;
                resolve(base64);
            } else {
                const base64 = reader.result.split(',')[1];
                resolve(base64);
            }
        };
        reader.onerror = reject;
    });
}

export function base64Size(base64String) {
    const padding = (base64String.match(/=*$/) || [''])[0].length;
    const base64Length = base64String.length;
    return (base64Length * 3) / 4 - padding;
}

// 文件柜点击预览：按扩展名决定用哪种预览方式，与邮件详情页现有的预览能力保持一致。
// office 需要 OnlyOffice / Office Online 支撑，调用方拿不到能力时应提示改为下载。
const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'jfif', 'webp'];
const INLINE_EXTS = ['pdf', 'txt', 'text', 'json', 'log', 'xml', 'yml', 'yaml', 'ini'];
const CSV_EXTS = ['csv', 'tsv'];
const MARKDOWN_EXTS = ['md', 'markdown'];
const OFFICE_EXTS = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf'];

export function previewKind(fileName) {
    const ext = getExtName(fileName);
    if (IMAGE_EXTS.includes(ext)) return 'image';
    if (INLINE_EXTS.includes(ext)) return 'iframe';
    if (CSV_EXTS.includes(ext)) return 'csv';
    if (MARKDOWN_EXTS.includes(ext)) return 'markdown';
    if (OFFICE_EXTS.includes(ext)) return 'office';
    return '';
}

export function compressImage(file, config = {}) {
    return new Promise((resolve, reject) => {

        if (file.size < (config.convertSize || 1024 * 1024)) {
            resolve(file)
        }

        new Compressor(file, {
            quality: config.quality || 0.8,
            mimeType: 'image/jpeg',
            success(result) {
                resolve(result);
            },
            error(err) {
                reject(err);
            },
        });
    });
}