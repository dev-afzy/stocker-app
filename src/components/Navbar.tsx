import { NavLink } from 'react-router-dom'
import { TrendingUp, Search, BarChart2 } from 'lucide-react'

export default function Navbar() {
  return (
    <nav className="border-b border-slate-800 bg-slate-900/80 backdrop-blur-sm sticky top-0 z-50">
      <div className="container mx-auto px-4 max-w-7xl flex items-center justify-between h-14">
        <div className="flex items-center gap-2">
          <BarChart2 className="w-5 h-5 text-blue-400" />
          <span className="font-bold text-slate-100 tracking-tight">Stocker</span>
          <span className="text-xs text-slate-500 ml-1 hidden sm:block">Indian Market Intelligence</span>
        </div>

        <div className="flex items-center gap-1">
          <NavLink
            to="/"
            className={({ isActive }) =>
              `flex items-center gap-2 px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
              }`
            }
          >
            <Search className="w-4 h-4" />
            Search
          </NavLink>
          <NavLink
            to="/trending"
            className={({ isActive }) =>
              `flex items-center gap-2 px-4 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
              }`
            }
          >
            <TrendingUp className="w-4 h-4" />
            Trending
          </NavLink>
        </div>
      </div>
    </nav>
  )
}
