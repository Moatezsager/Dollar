import express from 'express';
import { db, supabase, supabaseAnonKey } from '../../db';

const router = express.Router();

/**
 * Visitor messages are synced to Supabase `visitor_messages` (180-day
 * retention) and mirrored in local SQLite. The panel used to read only
 * SQLite, so every Render restart emptied the inbox while the cloud copy
 * survived. Read the cloud first; local rows that never synced are merged
 * in (deduplicated by sender+text+minute) so nothing is hidden either way.
 */
const cloudReady = () => !!(supabase && supabaseAnonKey && !supabaseAnonKey.includes('dummy'));
const COLUMNS = 'id, name, email, phone, message, status, created_at';

function localMessages(limit: number, offset: number): any[] {
  return db.prepare(`SELECT ${COLUMNS} FROM messages ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .all(limit, offset) as any[];
}

router.get('/messages', async (req: express.Request, res: express.Response) => {
  try {
    const requestedLimit = Number.parseInt(String(req.query.limit || ''), 10);
    const requestedOffset = Number.parseInt(String(req.query.offset || ''), 10);
    const limit = Number.isInteger(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 500) : 200;
    const offset = Number.isInteger(requestedOffset) ? Math.max(requestedOffset, 0) : 0;
    res.setHeader('Cache-Control', 'no-store');
    if (cloudReady()) {
      const { data, error } = await supabase!.from('visitor_messages')
        .select(COLUMNS).order('created_at', { ascending: false })
        .range(offset, offset + limit - 1).abortSignal(AbortSignal.timeout(10000));
      if (!error && Array.isArray(data)) {
        const key = (m: any) => [m.email, m.phone, m.message,
          String(m.created_at || '').slice(0, 16)].join('|');
        const seen = new Set(data.map(key));
        let local: any[] = [];
        try { local = localMessages(limit, 0); } catch { /* cloud copy stands */ }
        const merged = [...data, ...local.filter(m => !seen.has(key(m)))]
          .sort((a, b) => Date.parse(b.created_at || '') - Date.parse(a.created_at || ''))
          .slice(0, limit);
        return res.json(merged);
      }
      console.error('Visitor messages cloud read failed; serving local copy.');
    }
    return res.json(localMessages(limit, offset));
  } catch (error) {
    console.error("Error fetching messages:", error);
    if (!res.headersSent) res.status(500).json({ error: "حدث خطأ أثناء جلب الرسائل" });
  }
});

router.put('/messages/:id/status', async (req: express.Request, res: express.Response) => {
  try {
    const { id } = req.params;
    const { status } = req.body || {};
    if (!['new', 'read', 'replied'].includes(status)) {
      return res.status(400).json({ error: "حالة غير صالحة" });
    }
    // Cloud first (its ids are what the merged list shows for synced rows);
    // a local-only row falls through to SQLite. Updating both could hit an
    // unrelated local row that happens to share the numeric id.
    if (cloudReady()) {
      const { data, error } = await supabase!.from('visitor_messages')
        .update({ status }).eq('id', id).select('id').abortSignal(AbortSignal.timeout(10000));
      if (!error && data?.length) return res.json({ success: true });
      if (error) return res.status(502).json({ success: false, error: "تعذر تحديث الرسالة في قاعدة البيانات" });
    }
    const info = db.prepare('UPDATE messages SET status = ? WHERE id = ?').run(status, id);
    if (!info.changes) return res.status(404).json({ success: false, error: "الرسالة غير موجودة" });
    return res.json({ success: true });
  } catch (error) {
    console.error("Error updating message status:", error);
    if (!res.headersSent) res.status(500).json({ error: "حدث خطأ أثناء تحديث حالة الرسالة" });
  }
});

router.delete('/messages/:id', async (req: express.Request, res: express.Response) => {
  try {
    const { id } = req.params;
    if (cloudReady()) {
      const { data, error } = await supabase!.from('visitor_messages')
        .delete().eq('id', id).select('id').abortSignal(AbortSignal.timeout(10000));
      if (!error && data?.length) return res.json({ success: true });
      if (error) return res.status(502).json({ success: false, error: "تعذر حذف الرسالة من قاعدة البيانات" });
    }
    const info = db.prepare('DELETE FROM messages WHERE id = ?').run(id);
    if (!info.changes) return res.status(404).json({ success: false, error: "الرسالة غير موجودة" });
    return res.json({ success: true });
  } catch (error) {
    console.error("Error deleting message:", error);
    if (!res.headersSent) res.status(500).json({ error: "حدث خطأ أثناء حذف الرسالة" });
  }
});

export default router;
