import http from '@/axios/index.js';

export function driveStatus() {
    return http.get('/drive/status');
}

export function driveAuthUrl() {
    return http.get('/drive/auth-url');
}

export function driveConnect(data) {
    return http.post('/drive/auth/callback', data);
}

export function driveBackupOld(data) {
    return http.post('/drive/backup/old', data, {timeout: 180000});
}

export function driveRetry() {
    return http.post('/drive/backup/retry', {}, {timeout: 180000});
}

export function driveDisconnect() {
    return http.delete('/drive/account');
}
