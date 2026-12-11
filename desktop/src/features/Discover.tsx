import { useState, type FormEvent } from 'react'
import {
  Button, Dialog, DialogContent, DialogTitle, IconButton, Stack, TextField,
  ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material'
import CloseOutlined from '@mui/icons-material/CloseOutlined'
import OpenInNew from '@mui/icons-material/OpenInNew'
import { useActions } from '../actions'
import { useTranslation } from 'react-i18next'

const sites = [
  { name: 'MakerWorld', domain: 'makerworld.com' },
  { name: 'Printables', domain: 'printables.com' },
  { name: 'Thingiverse', domain: 'thingiverse.com' },
] as const
type SearchScope = typeof sites[number]['domain'] | 'all'

function googleSearchUrl(query: string, scope: SearchScope) {
  const domains = scope === 'all' ? sites.map(({ domain }) => domain) : [scope]
  const restriction = domains.map((domain) => `site:${domain}`).join(' OR ')
  return `https://www.google.com/search?${new URLSearchParams({ q: `${query} (${restriction})` })}`
}

export function DiscoverDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const { openUrl } = useActions()
  const [input, setInput] = useState('')
  const [scope, setScope] = useState<SearchScope>('all')
  const query = input.trim()

  const search = (event: FormEvent) => {
    event.preventDefault()
    if (query) void openUrl(googleSearchUrl(query, scope))
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="discover-title">
      <DialogTitle id="discover-title" sx={{ pr: 7 }}>{t('nav.discover')}</DialogTitle>
      <IconButton aria-label={t('common.close')} onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }}>
        <CloseOutlined fontSize="small" />
      </IconButton>
      <DialogContent>
        <Stack component="form" aria-label={t('discover.search')} spacing={1.5} onSubmit={search} sx={{ pt: 0.5 }}>
          <Stack direction="row" spacing={1}>
            <TextField autoFocus size="small" label={t('discover.keywords')} placeholder={t('discover.placeholder')} value={input}
              onChange={(event) => setInput(event.target.value)} fullWidth />
            <Button type="submit" variant="contained" disabled={!query}
              endIcon={<OpenInNew />}
              sx={{ flexShrink: 0, px: 2.5 }}>
              {t('discover.searchGoogle')}
            </Button>
          </Stack>
          <Stack direction="row" spacing={1.25} alignItems="center">
            <Typography id="discover-search-scope" variant="caption" color="text.secondary">{t('discover.scope')}</Typography>
            <ToggleButtonGroup size="small" color="primary" exclusive value={scope} aria-labelledby="discover-search-scope"
              onChange={(_, value: SearchScope | null) => { if (value !== null) setScope(value) }}
              sx={{ '& .MuiToggleButton-root': { py: 0.5, px: 1.25, textTransform: 'none' } }}>
              <ToggleButton value="all">{t('discover.allSites')}</ToggleButton>
              {sites.map(({ name, domain }) => <ToggleButton key={domain} value={domain}>{name}</ToggleButton>)}
            </ToggleButtonGroup>
          </Stack>
        </Stack>
        <Stack component="section" aria-labelledby="discover-sites-title" spacing={0.5}
          sx={{ mt: 2.5, pt: 1.5, borderTop: 1, borderColor: 'divider' }}>
          <Typography id="discover-sites-title" variant="caption" color="text.secondary">{t('discover.openSites')}</Typography>
          <Stack direction="row" spacing={0.5}>
            {sites.map(({ name, domain }) => (
              <Button key={domain} size="small" color="inherit"
                endIcon={<OpenInNew fontSize="small" />} onClick={() => void openUrl(`https://${domain}/`)}>
                {name}
              </Button>
            ))}
          </Stack>
        </Stack>
      </DialogContent>
    </Dialog>
  )
}
