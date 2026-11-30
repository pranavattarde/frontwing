const https = require('https');
const { pool } = require('../config/db');
const { redisClient } = require('../config/redis');

const EDITORIAL_CACHE_KEY = 'cache:editorial:v2';
const EDITORIAL_CACHE_TTL = 3600 * 12; // 12 hours in Redis

class EditorialService {
  /**
   * Helper to fetch RSS XML feed over HTTPS
   */
  static async fetchXml(url) {
    return new Promise((resolve, reject) => {
      const req = https.get(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FrontWing-F1-Intelligence/1.0',
          'Accept': 'application/rss+xml, application/xml, text/xml, */*'
        },
        timeout: 10000
      }, (res) => {
        // Follow simple redirects
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return resolve(this.fetchXml(res.headers.location));
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`HTTP ${res.statusCode} fetching RSS feed`));
        }
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve(data));
      });

      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('RSS fetch timed out after 10s'));
      });
    });
  }

  /**
   * Clean HTML tags, decode entities, and strip CDATA
   */
  static cleanText(text) {
    if (!text) return '';
    return text
      .replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Retrieve current editorial content (Featured debriefs and Trending insights)
   */
  static async getCurrentEditorial() {
    // 1. Try Redis cache
    try {
      if (redisClient.isOpen) {
        const cached = await redisClient.get(EDITORIAL_CACHE_KEY);
        if (cached) {
          return JSON.parse(cached);
        }
      }
    } catch (err) {
      console.warn('[EditorialService] Redis lookup warning:', err.message);
    }

    // 2. Query PostgreSQL
    try {
      const res = await pool.query(
        "SELECT id,category,title,summary,source_outlet,source_url,published_at,last_updated FROM editorial_content ORDER BY published_at DESC LIMIT 10"
      );
      if (res.rows.length >= 2) {
        const featured = res.rows
          .filter(r => r.category === 'featured_debrief')
          .slice(0, 2)
          .map(r => ({
            ...r,
            summary: this.cleanText(r.summary)
          }));
        const insights = res.rows
          .filter(r => r.category === 'trending_insight')
          .slice(0, 3)
          .map(r => ({
            ...r,
            summary: this.cleanText(r.summary),
            headline: r.headline || r.title,

          }));

        const payload = {
          featured_stories: featured,
          trending_insights: insights,
          last_updated: res.rows[0].last_updated,
          source: 'reputable_f1_media'
        };

        if (redisClient.isOpen) {
          try {
            await redisClient.setEx(EDITORIAL_CACHE_KEY, EDITORIAL_CACHE_TTL, JSON.stringify(payload));
          } catch {}
        }
        return payload;
      }
    } catch (dbErr) {
      console.warn('[EditorialService] DB lookup note:', dbErr.message);
    }

    // 3. Trigger refresh on-demand
    return await this.refreshEditorial();
  }

  /**
   * Fetch real F1 tactical debriefs & news and persist to PostgreSQL
   */
  static async refreshEditorial() {
    console.log('[EditorialService] Refreshing live F1 editorial news & tactical analysis...');

    const rssUrl = 'https://news.google.com/rss/search?q=Formula+1+race+strategy+analysis&hl=en-US&gl=US&ceid=US:en';

    let xmlData = '';
    try {
      xmlData = await this.fetchXml(rssUrl);
    } catch (fetchErr) {
      console.warn('[EditorialService] RSS fetch error:', fetchErr.message);
      // Fallback: If network fails, return existing DB content with its last timestamp (Fix V requirement 3)
      const existing = await pool.query("SELECT id,category,title,summary,source_outlet,source_url,published_at,last_updated FROM editorial_content ORDER BY published_at DESC LIMIT 10");
      if (existing.rows.length > 0) {
        return {
          featured_stories: existing.rows.filter(r => r.category === 'featured_debrief').slice(0, 2),
          trending_insights: existing.rows.filter(r => r.category === 'trending_insight').slice(0, 3),
          last_updated: existing.rows[0].last_updated,
          status: 'cached_fallback',
          note: 'Showing last verified batch due to upstream network timeout'
        };
      }
      throw fetchErr;
    }

    // Parse RSS items
    const itemMatches = xmlData.split('<item>').slice(1, 12);
    const parsedArticles = [];

    for (const raw of itemMatches) {
      const titleMatch = raw.match(/<title>(.*?)<\/title>/s);
      const linkMatch = raw.match(/<link>(.*?)<\/link>/s) || raw.match(/<link\/?>(.*?)$/m);
      const pubDateMatch = raw.match(/<pubDate>(.*?)<\/pubDate>/s);
      const sourceMatch = raw.match(/<source[^>]*>(.*?)<\/source>/s);
      const descMatch = raw.match(/<description>(.*?)<\/description>/s);

      const rawTitle = this.cleanText(titleMatch ? titleMatch[1] : '');
      const source = this.cleanText(sourceMatch ? sourceMatch[1] : 'F1 Media');
      const url = linkMatch ? linkMatch[1].trim() : 'https://www.formula1.com';
      const pubDate = pubDateMatch ? new Date(pubDateMatch[1]).toISOString() : new Date().toISOString();
      const summary = this.cleanText(descMatch ? descMatch[1] : rawTitle);

      if (rawTitle && rawTitle.length > 10) {
        parsedArticles.push({
          title: rawTitle,
          summary: summary.length > 250 ? summary.slice(0, 250) + '...' : summary,
          source_outlet: source,
          source_url: url,
          published_at: pubDate
        });
      }
    }

    if (parsedArticles.length === 0) {
      throw new Error('No articles parsed from RSS feed');
    }

    // Assign top 2 as Featured Debriefs, next 3 as Trending Insights with tactical metrics
    const featuredArticles = parsedArticles.slice(0, 2).map((a, i) => ({
      ...a,
      category: 'featured_debrief',
      metrics: {
        feature_type: i === 0 ? 'GRAND_PRIX_STRATEGY_DEBRIEF' : 'TACTICAL_RACE_ANALYSIS',
        outlet: a.source_outlet
      }
    }));

    const tacticalInsights = parsedArticles.slice(2, 5).map(article => ({
      ...article, category: 'trending_insight', headline: article.title
    }));
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('editorial-refresh'))");
      await client.query('DELETE FROM editorial_content');
      for (const item of [...featuredArticles, ...tacticalInsights]) {
        await client.query(
          `INSERT INTO editorial_content (
            category, title, summary, source_outlet, source_url, published_at, metrics, last_updated
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
          [
            item.category,
            item.title,
            item.summary,
            item.source_outlet,
            item.source_url,
            item.published_at,
            JSON.stringify(item.metrics || {})
          ]
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    const payload = {
      featured_stories: featuredArticles,
      trending_insights: tacticalInsights,
      last_updated: new Date().toISOString(),
      source: 'reputable_f1_media'
    };

    if (redisClient.isOpen) {
      try {
        await redisClient.setEx(EDITORIAL_CACHE_KEY, EDITORIAL_CACHE_TTL, JSON.stringify(payload));
      } catch {}
    }

    console.log(`[EditorialService] Successfully ingested ${featuredArticles.length} featured debriefs and ${tacticalInsights.length} tactical insights.`);
    return payload;
  }

  /**
   * Initialize 12-hour scheduled recurring refresh job
   */
  static startScheduledJob() {
    const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

    // Initial check on startup after 8 seconds
    setTimeout(async () => {
      try {
        const check = await pool.query("SELECT COUNT(*) FROM editorial_content");
        if (parseInt(check.rows[0].count, 10) === 0) {
          console.log('[EditorialService] No editorial content found, running initial fetch...');
          await this.refreshEditorial();
        }
      } catch (err) {
        console.warn('[EditorialService] Initial startup check note:', err.message);
      }
    }, 8000);

    // Schedule every 12 hours
    setInterval(async () => {
      try {
        console.log('[EditorialService] Running scheduled 12-hour editorial update...');
        await this.refreshEditorial();
      } catch (jobErr) {
        console.error('[EditorialService] Scheduled editorial refresh job failed:', jobErr.message);
      }
    }, TWELVE_HOURS_MS);
  }
}

module.exports = { EditorialService };
