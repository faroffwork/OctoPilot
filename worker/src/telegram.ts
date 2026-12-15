import type { TelegramClient, TelegramMessageOptions, TelegramUpdate, TelegramUser } from './types';

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class HttpTelegramClient implements TelegramClient {
  private readonly baseUrl: string;
  private readonly fileBaseUrl: string;

  constructor(token: string) {
    this.baseUrl = `https://api.telegram.org/bot${token}`;
    this.fileBaseUrl = `https://api.telegram.org/file/bot${token}`;
  }

  private async call<T>(
    method: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<T> {
    const res = await fetch(`${this.baseUrl}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    const data = (await res.json()) as {
      ok: boolean;
      result?: T;
      description?: string;
    };
    if (!data.ok) {
      throw new Error(`Telegram API ${method} failed: ${data.description || res.statusText}`);
    }
    return data.result as T;
  }

  async sendMessage(
    chatId: number,
    text: string,
    options?: TelegramMessageOptions
  ): Promise<{ message_id?: number }> {
    return this.call<{ message_id: number }>('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: options?.parse_mode ?? 'HTML',
      disable_web_page_preview: options?.disable_web_page_preview ?? true,
      ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
    });
  }

  async editMessageText(
    chatId: number,
    messageId: number,
    text: string,
    options?: TelegramMessageOptions
  ): Promise<void> {
    try {
      await this.call('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: options?.parse_mode ?? 'HTML',
        disable_web_page_preview: options?.disable_web_page_preview ?? true,
        ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('message is not modified')) {
        throw err;
      }
    }
  }

  async answerCallbackQuery(
    callbackQueryId: string,
    text?: string,
    showAlert = false
  ): Promise<void> {
    await this.call('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      ...(text ? { text } : {}),
      show_alert: showAlert,
    });
  }

  async deleteMessage(chatId: number, messageId: number): Promise<void> {
    try {
      await this.call('deleteMessage', {
        chat_id: chatId,
        message_id: messageId,
      });
    } catch {
      // Ignore if bot lacks permission or message already deleted
    }
  }

  async downloadFile(fileId: string): Promise<{ bytes: Uint8Array; filePath: string }> {
    const fileInfo = await this.call<{ file_path?: string; file_size?: number }>('getFile', {
      file_id: fileId,
    });
    if (!fileInfo.file_path) {
      throw new Error('Telegram did not return a downloadable file_path.');
    }
    const res = await fetch(`${this.fileBaseUrl}/${fileInfo.file_path}`);
    if (!res.ok) {
      throw new Error(`Failed to download Telegram file (${res.status}).`);
    }
    const buffer = await res.arrayBuffer();
    return {
      bytes: new Uint8Array(buffer),
      filePath: fileInfo.file_path,
    };
  }

  async sendDocument(
    chatId: number,
    params: {
      fileName: string;
      content: string | Uint8Array;
      mimeType?: string;
      caption?: string;
    },
    options?: Pick<TelegramMessageOptions, 'parse_mode' | 'reply_markup'>
  ): Promise<{ message_id?: number }> {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    const blobPart =
      typeof params.content === 'string'
        ? params.content
        : new Uint8Array(params.content);
    form.append(
      'document',
      new Blob([blobPart], { type: params.mimeType || 'application/json' }),
      params.fileName
    );
    if (params.caption) {
      form.append('caption', params.caption);
      form.append('parse_mode', options?.parse_mode ?? 'HTML');
    }
    if (options?.reply_markup) {
      form.append('reply_markup', JSON.stringify(options.reply_markup));
    }

    const res = await fetch(`${this.baseUrl}/sendDocument`, {
      method: 'POST',
      body: form,
    });
    const data = (await res.json()) as {
      ok: boolean;
      result?: { message_id?: number };
      description?: string;
    };
    if (!data.ok) {
      throw new Error(`Telegram API sendDocument failed: ${data.description || res.statusText}`);
    }
    return data.result || {};
  }

  async getMe(): Promise<TelegramUser> {
    return this.call<TelegramUser>('getMe', {});
  }

  async deleteWebhook(dropPendingUpdates = false): Promise<boolean> {
    return this.call<boolean>('deleteWebhook', {
      drop_pending_updates: dropPendingUpdates,
    });
  }

  async getUpdates(
    offset: number,
    timeoutSeconds = 25,
    signal?: AbortSignal
  ): Promise<TelegramUpdate[]> {
    return this.call<TelegramUpdate[]>(
      'getUpdates',
      {
        offset,
        timeout: timeoutSeconds,
        allowed_updates: ['message', 'callback_query'],
      },
      signal
    );
  }

  async setWebhook(url: string, secretToken?: string): Promise<boolean> {
    return this.call<boolean>('setWebhook', {
      url,
      allowed_updates: ['message', 'callback_query'],
      ...(secretToken ? { secret_token: secretToken } : {}),
    });
  }

  async setMyCommands(): Promise<boolean> {
    return this.call<boolean>('setMyCommands', {
      commands: [
        { command: 'start', description: 'Open main control menu' },
        { command: 'accounts', description: 'List & switch GitHub accounts' },
        { command: 'addaccount', description: 'Add a GitHub account via token' },
        { command: 'repos', description: 'Browse repositories & details' },
        { command: 'codespaces', description: 'Manage GitHub Codespaces' },
        { command: 'newrepo', description: 'Create new repo & upload ZIP' },
        { command: 'backup', description: 'Upload accounts backup to Telegram' },
        { command: 'restore', description: 'Restore accounts from backup or tokens' },
        { command: 'webtoken', description: 'Generate temporary website access token' },
        { command: 'users', description: 'Admin: manage allowed Telegram users' },
        { command: 'cancel', description: 'Cancel current operation' },
      ],
    });
  }
}
