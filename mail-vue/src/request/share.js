import http from '@/axios/index.js';

export function createShare(data) {
    return http.post('/share/create', data);
}

export function shareList() {
    return http.get('/share/list');
}

export function attachmentShareStats(emailId) {
    return http.get('/share/attachment-stats', {params: {emailId}});
}

export function revokeShare(shareId) {
    return http.delete(`/share/${shareId}`);
}

export function fileList(params) {
    return http.get('/file/list', {params});
}

export function uploadFile(data) {
    return http.post('/file/upload', data, {timeout: 120000});
}

export function deleteFile(fileId, deleteObject = false) {
    return http.delete(`/file/${fileId}`, {params: deleteObject ? {deleteObject: 1} : {}});
}

export function deleteAttachment(attId, deleteObject = false) {
    return http.delete(`/file/att/${attId}`, {params: deleteObject ? {deleteObject: 1} : {}});
}
