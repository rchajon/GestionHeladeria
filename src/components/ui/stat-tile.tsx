import { cn } from '@/lib/utils'

// Tailwind solo genera las clases que encuentra escritas completas: armarlas con
// `bg-${color}-500/5` deja algunos colores sin estilo.
const TONES = {
  cyan:    { box: 'bg-cyan-500/5 border-cyan-500/20',       icon: 'bg-cyan-500/20',    label: 'text-cyan-400' },
  blue:    { box: 'bg-blue-500/5 border-blue-500/20',       icon: 'bg-blue-500/20',    label: 'text-blue-400' },
  emerald: { box: 'bg-emerald-500/5 border-emerald-500/20', icon: 'bg-emerald-500/20', label: 'text-emerald-400' },
  amber:   { box: 'bg-amber-500/5 border-amber-500/20',     icon: 'bg-amber-500/20',   label: 'text-amber-400' },
  rose:    { box: 'bg-rose-500/5 border-rose-500/20',       icon: 'bg-rose-500/20',    label: 'text-rose-400' },
  violet:  { box: 'bg-violet-500/5 border-violet-500/20',   icon: 'bg-violet-500/20',  label: 'text-violet-400' },
} as const

export type StatTone = keyof typeof TONES

export function StatTile({ label, value, tone, icon }: {
  label: string
  value: React.ReactNode
  tone:  StatTone
  icon:  React.ReactNode
}) {
  const styles = TONES[tone]
  return (
    <div className={cn('border rounded-2xl p-4 flex items-center gap-3', styles.box)}>
      <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0', styles.icon)} aria-hidden>
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-xl font-bold text-white">{value}</p>
        <p className={cn('text-xs', styles.label)}>{label}</p>
      </div>
    </div>
  )
}
