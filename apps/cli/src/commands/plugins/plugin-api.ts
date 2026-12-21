import { getHttpClient } from '../../services/http-client';

/**
 * The plugin endpoints have no typed method on ApiService, so these commands go through the
 * same HTTP client (base URL, token, refresh) and read the response body.
 */
export interface PluginApi {
    get(path: string): Promise<unknown>;
    post(path: string, body?: unknown): Promise<unknown>;
    delete(path: string): Promise<unknown>;
}

export function pluginApi(): PluginApi {
    const http = getHttpClient();
    return {
        async get(path) {
            const response = await http.get(path);
            return response.data;
        },
        async post(path, body) {
            const response = await http.post(path, body);
            return response.data;
        },
        async delete(path) {
            const response = await http.delete(path);
            return response.data;
        },
    };
}
