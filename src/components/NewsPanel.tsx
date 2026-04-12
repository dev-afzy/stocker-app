import { ExternalLink, Clock } from 'lucide-react'
import type { NewsArticle } from '../lib/types'

interface Props { articles: NewsArticle[]; loading: boolean }

function relativeTime(epochSeconds: number): string {
  const diff = Date.now() / 1000 - epochSeconds
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return `${Math.floor(diff / 86400)}d ago`
}

export default function NewsPanel({ articles, loading }: Props) {
  if (loading) return <div className="flex items-center justify-center py-16 text-slate-500 text-sm">Loading news…</div>
  if (articles.length === 0) return <div className="py-16 text-center text-slate-600 text-sm">No news articles found.</div>

  return (
    <div className="space-y-3">
      {articles.map(article => {
        const thumb = article.thumbnail?.resolutions?.find(r => r.tag === 'original' || r.width >= 200)
        return (
          <a
            key={article.uuid}
            href={article.link}
            target="_blank"
            rel="noopener noreferrer"
            className="flex gap-3 p-3 card hover:bg-slate-800/60 transition-colors group"
          >
            {thumb && (
              <img
                src={thumb.url}
                alt=""
                className="w-20 h-16 object-cover rounded-lg shrink-0 bg-slate-800"
                onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
              />
            )}
            <div className="flex-1 min-w-0">
              <p className="text-sm text-slate-200 font-medium leading-snug line-clamp-2 group-hover:text-blue-300 transition-colors">
                {article.title}
              </p>
              <div className="flex items-center gap-2 mt-1.5">
                <span className="text-xs text-slate-500">{article.publisher}</span>
                <span className="text-slate-700">·</span>
                <span className="flex items-center gap-1 text-xs text-slate-500">
                  <Clock className="w-3 h-3" />
                  {relativeTime(article.providerPublishTime)}
                </span>
                {article.relatedTickers.length > 0 && (
                  <>
                    <span className="text-slate-700">·</span>
                    <span className="text-xs text-blue-500">{article.relatedTickers.slice(0, 2).join(', ')}</span>
                  </>
                )}
              </div>
            </div>
            <ExternalLink className="w-3.5 h-3.5 text-slate-600 group-hover:text-blue-400 shrink-0 mt-1 transition-colors" />
          </a>
        )
      })}
    </div>
  )
}
