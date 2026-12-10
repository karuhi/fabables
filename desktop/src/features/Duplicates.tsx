// 重複: 中身が同じファイル（サイズ → SHA-256）と、名前が似ているモデル。
import { useMemo, useState } from 'react'
import { Box, Button, Chip, CircularProgress, Divider, IconButton, Link, Paper, Stack, Tab, Tabs, Tooltip, Typography } from '@mui/material'
import DeleteOutline from '@mui/icons-material/DeleteOutline'
import FolderCopyOutlined from '@mui/icons-material/FolderCopyOutlined'
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined'
import { api, type LibFile, type Model } from '../api'
import { useActions } from '../actions'
import { fmt, similarNameKey } from '../domain'
import { EmptyState, ModelThumb, PageHeader } from '../components/ui'
import { useStore } from '../store'

export function DuplicatesView() {
  const [tab, setTab] = useState<'files' | 'names'>('files')
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <PageHeader title="重複">
        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ minHeight: 36, '& .MuiTab-root': { minHeight: 36, py: 0 } }}>
          <Tab value="files" label="同じファイル" />
          <Tab value="names" label="似た名前のモデル" />
        </Tabs>
      </PageHeader>
      <Box sx={{ flex: 1, overflowY: 'auto' }}>{tab === 'files' ? <SameFiles /> : <SimilarNames />}</Box>
    </Box>
  )
}

function SameFiles() {
  const { lib, notify } = useStore()
  const actions = useActions()
  // 結果は id だけ持ち、表示は最新のスナップショットから引く（削除するとその場で消える）
  const [groups, setGroups] = useState<number[][] | null>(null)
  const [scanning, setScanning] = useState(false)
  const scan = async () => {
    setScanning(true)
    try { setGroups(await api.scanDuplicates()) } catch (e) { notify(String(e), 'error') } finally { setScanning(false) }
  }

  const live = useMemo(() => (groups ?? [])
    .map((ids) => ids.map((id) => lib.file(id)).filter((f): f is LibFile => !!f).sort((a, b) => a.addedAt - b.addedAt))
    .filter((g) => g.length > 1)
    .sort((a, b) => b[0].size * (b.length - 1) - a[0].size * (a.length - 1)), [groups, lib])
  const reclaim = live.reduce((s, g) => s + g[0].size * (g.length - 1), 0)

  if (!groups) {
    return (
      <EmptyState icon={<FolderCopyOutlined fontSize="inherit" />} title="同じ中身のファイルを探します">
        <Typography variant="body2">ライブラリ内の全ファイルをサイズで絞り込み、中身（SHA-256）が一致するものをまとめます。</Typography>
        <Button variant="contained" onClick={scan} disabled={scanning} startIcon={scanning ? <CircularProgress size={16} color="inherit" /> : undefined}>
          {scanning ? '調べています…' : '重複を探す'}
        </Button>
      </EmptyState>
    )
  }
  return (
    <Box sx={{ p: 3 }}>
      <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          {live.length ? `${live.length} 組の重複。古い 1 つを残して消すと ${fmt.bytes(reclaim)} 空きます。` : '重複しているファイルはありません。'}
        </Typography>
        <Button onClick={scan} disabled={scanning} startIcon={scanning ? <CircularProgress size={16} /> : undefined}>もう一度調べる</Button>
      </Stack>
      <Stack spacing={1.5}>
        {live.map((g) => (
          <Paper key={g.map((f) => f.id).join('-')} variant="outlined" sx={{ borderRadius: 2 }}>
            <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1 }}>
              <Typography variant="subtitle2" noWrap sx={{ flex: 1 }}>{g[0].fileName}</Typography>
              <Typography variant="caption" color="text.secondary">{fmt.bytes(g[0].size)} × {g.length}</Typography>
            </Stack>
            <Divider />
            {g.map((f, i) => {
              const m = f.modelId != null ? lib.model(f.modelId) : undefined
              return (
                <Stack key={f.id} direction="row" alignItems="center" spacing={1.5} sx={{ px: 2, py: 0.75 }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" alignItems="center" spacing={1}>
                      {m ? <ModelLink model={m} /> : <Typography variant="body2" color="text.secondary">作品なし</Typography>}
                      {i === 0 && <Chip size="small" label="最初に追加" sx={{ height: 20, fontSize: 11 }} />}
                    </Stack>
                    <Typography variant="caption" color="text.secondary" noWrap component="div">{f.fileName} · {fmt.date(f.addedAt)}</Typography>
                  </Box>
                  <Tooltip title="フォルダに表示"><IconButton size="small" onClick={() => actions.reveal(f.path)}><FolderOpenOutlined fontSize="small" /></IconButton></Tooltip>
                  <Tooltip title="ゴミ箱に入れる"><IconButton size="small" onClick={() => actions.deleteFiles([f])}><DeleteOutline fontSize="small" /></IconButton></Tooltip>
                </Stack>
              )
            })}
          </Paper>
        ))}
      </Stack>
    </Box>
  )
}

function ModelLink({ model }: { model: Model }) {
  const { openModel } = useStore()
  return <Link component="button" variant="body2" underline="hover" onClick={() => openModel(model.id)} sx={{ textAlign: 'left', fontWeight: 500 }}>{model.name}</Link>
}

/** "Benchy (2)" と "benchy - 12345" のように、同じものを別々に取り込んだらしいモデル。 */
function SimilarNames() {
  const { lib, openModel } = useStore()
  const actions = useActions()
  const groups = useMemo(() => {
    const by = new Map<string, Model[]>()
    for (const m of lib.snap.models) {
      const k = similarNameKey(m.name)
      if (k) by.set(k, [...(by.get(k) ?? []), m])
    }
    return [...by.values()].filter((g) => g.length > 1).map((g) => [...g].sort((a, b) => a.createdAt - b.createdAt))
  }, [lib])
  if (!groups.length) return <EmptyState title="似た名前のモデルはありません" />
  return (
    <Box sx={{ p: 3 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>大文字小文字・記号・末尾の番号を無視して同じ名前になるモデルです。中身を見比べて、不要な方を削除してください。</Typography>
      <Stack spacing={1.5}>
        {groups.map((g) => (
          <Paper key={g[0].id} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
            <Stack direction="row" spacing={1.5} sx={{ overflowX: 'auto' }}>
              {g.map((m) => (
                <Stack key={m.id} spacing={0.75} sx={{ width: 168, flexShrink: 0 }}>
                  <Box onClick={() => openModel(m.id)} sx={{ cursor: 'pointer' }}><ModelThumb model={m} sx={{ width: '100%', aspectRatio: '1', height: 'auto' }} /></Box>
                  <ModelLink model={m} />
                  <Typography variant="caption" color="text.secondary">
                    {fmt.date(m.createdAt)} · ファイル {lib.files(m.id).length}
                  </Typography>
                  <Button size="small" color="error" startIcon={<DeleteOutline />} onClick={() => actions.deleteModels([m])} sx={{ alignSelf: 'flex-start' }}>削除…</Button>
                </Stack>
              ))}
            </Stack>
          </Paper>
        ))}
      </Stack>
    </Box>
  )
}
