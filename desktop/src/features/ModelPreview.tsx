// 3D プレビューの操作 UI: 視点・表示モード・色・パーツ・グリッド・拡大・寸法表示。
import { useState } from 'react'
import { Box, Dialog, IconButton, MenuItem, Popover, Select, Stack, ToggleButton, ToggleButtonGroup, Tooltip, Typography, alpha, type Theme } from '@mui/material'
import CloseOutlined from '@mui/icons-material/CloseOutlined'
import GridOnOutlined from '@mui/icons-material/GridOnOutlined'
import OpenInFullOutlined from '@mui/icons-material/OpenInFullOutlined'
import PaletteOutlined from '@mui/icons-material/PaletteOutlined'
import { DEFAULT_COLOR, fmt, SWATCHES } from '../domain'
import { Viewer, type RenderMode, type ViewAngle, type ViewerStats } from '../three/Viewer'

const ANGLES: { value: ViewAngle; label: string }[] = [
  { value: 'iso', label: '斜め' }, { value: 'top', label: '上' }, { value: 'front', label: '正面' }, { value: 'side', label: '横' },
]
const MODES: { value: RenderMode; label: string }[] = [{ value: 'solid', label: 'ソリッド' }, { value: 'wire', label: 'ワイヤー' }, { value: 'xray', label: '透過' }]

export function ModelPreview({ path, color, onColor, height }: { path: string; color: string | null; onColor: (hex: string) => void; height: number }) {
  const [expanded, setExpanded] = useState(false)
  const props = { path, color: color ?? DEFAULT_COLOR, onColor }
  return (
    <>
      <PreviewPane {...props} height={height} onExpand={() => setExpanded(true)} />
      <Dialog open={expanded} onClose={() => setExpanded(false)} fullScreen>
        <PreviewPane {...props} height="100vh" onClose={() => setExpanded(false)} />
      </Dialog>
    </>
  )
}

function PreviewPane({ path, color, onColor, height, onExpand, onClose }: {
  path: string; color: string; onColor: (hex: string) => void; height: number | string; onExpand?: () => void; onClose?: () => void
}) {
  const [angle, setAngle] = useState<ViewAngle>('iso')
  const [nonce, setNonce] = useState(0)
  const [mode, setMode] = useState<RenderMode>('solid')
  const [grid, setGrid] = useState(true)
  const [parts, setParts] = useState<string[]>([])
  const [part, setPart] = useState<number | null>(null)
  const [stats, setStats] = useState<ViewerStats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [palette, setPalette] = useState<HTMLElement | null>(null)

  return (
    <Box sx={{ position: 'relative', height, borderRadius: onClose ? 0 : 2, overflow: 'hidden', bgcolor: 'action.hover' }}>
      <Viewer path={path} color={color} mode={mode} angle={angle} angleNonce={nonce} grid={grid} part={part}
        onParts={(p) => { setParts(p); setPart(null); setError(null) }} onStats={setStats} onError={setError} />
      {error && <Typography color="error" variant="body2" sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', p: 3, textAlign: 'center' }}>{error}</Typography>}

      {/* 上: 視点とモード */}
      <Stack direction="row" spacing={1} sx={{ position: 'absolute', top: 8, left: 8, right: 8 }} alignItems="flex-start">
        <ToggleButtonGroup size="small" exclusive value={angle} onChange={(_, v) => { if (v) setAngle(v); setNonce((n) => n + 1) }} sx={glass}>
          {ANGLES.map((a) => <ToggleButton key={a.value} value={a.value} sx={{ px: 1.25, py: 0.25 }}>{a.label}</ToggleButton>)}
        </ToggleButtonGroup>
        <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)} sx={glass}>
          {MODES.map((m) => <ToggleButton key={m.value} value={m.value} sx={{ px: 1.25, py: 0.25 }}>{m.label}</ToggleButton>)}
        </ToggleButtonGroup>
        <Box sx={{ flex: 1 }} />
        {onClose && <IconButton onClick={onClose} sx={glass}><CloseOutlined /></IconButton>}
      </Stack>

      {/* 下: 寸法・パーツ・色・グリッド・拡大 */}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ position: 'absolute', bottom: 8, left: 8, right: 8 }}>
        {stats && (
          <Box sx={{ ...glass, px: 1.25, py: 0.5, borderRadius: 1.5, fontSize: 11, lineHeight: 1.5, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>
            <div>{stats.size.map(fmt.mm).join(' × ')} mm</div>
            <div>頂点 {stats.vertices.toLocaleString()} · 三角形 {stats.triangles.toLocaleString()}</div>
          </Box>
        )}
        <Box sx={{ flex: 1 }} />
        {parts.length > 1 && (
          <Select size="small" value={part ?? -1} onChange={(e) => { const v = Number(e.target.value); setPart(v < 0 ? null : v) }} sx={{ ...glass, fontSize: 12, maxWidth: 200 }}>
            <MenuItem value={-1}>すべてのパーツ（{parts.length}）</MenuItem>
            {parts.map((p, i) => <MenuItem key={i} value={i}>{p}</MenuItem>)}
          </Select>
        )}
        <Tooltip title="色"><IconButton size="small" onClick={(e) => setPalette(e.currentTarget)} sx={glass}><PaletteOutlined fontSize="small" sx={{ color }} /></IconButton></Tooltip>
        <Tooltip title="グリッド"><IconButton size="small" onClick={() => setGrid(!grid)} sx={{ ...glass, color: grid ? 'primary.main' : undefined }}><GridOnOutlined fontSize="small" /></IconButton></Tooltip>
        {onExpand && <Tooltip title="拡大表示"><IconButton size="small" onClick={onExpand} sx={glass}><OpenInFullOutlined fontSize="small" /></IconButton></Tooltip>}
      </Stack>

      <Popover open={!!palette} anchorEl={palette} onClose={() => setPalette(null)} anchorOrigin={{ vertical: 'top', horizontal: 'center' }} transformOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Stack direction="row" spacing={0.75} sx={{ p: 1.25 }} alignItems="center">
          {SWATCHES.map((c) => (
            <Box key={c} onClick={() => { onColor(c); setPalette(null) }} sx={{
              width: 22, height: 22, borderRadius: '50%', bgcolor: c, cursor: 'pointer', border: 1, borderColor: 'divider',
              outline: c.toLowerCase() === color.toLowerCase() ? 2 : 0, outlineColor: 'primary.main', outlineOffset: 2,
            }} />
          ))}
          <Tooltip title="ほかの色">
            <Box component="label" sx={{ width: 22, height: 22, borderRadius: '50%', cursor: 'pointer', background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)', position: 'relative' }}>
              <input type="color" value={color} onChange={(e) => onColor(e.target.value.toUpperCase())} style={{ opacity: 0, position: 'absolute', inset: 0, cursor: 'pointer' }} />
            </Box>
          </Tooltip>
        </Stack>
      </Popover>
    </Box>
  )
}

const glass = {
  bgcolor: (t: Theme) => alpha(t.palette.background.paper, 0.85),
  backdropFilter: 'blur(8px)',
} as const
