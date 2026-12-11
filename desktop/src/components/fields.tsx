// 入力したそばから保存する欄。打鍵ごとに DB を書かないよう、止まってから・フォーカスが外れたときに保存する。
import { useEffect, useRef, useState } from 'react'
import { InputBase, TextField, type TextFieldProps, type SxProps } from '@mui/material'
import { useTranslation } from 'react-i18next'

function useAutosave(value: string, save: (v: string) => void, delay = 600) {
  const [text, setText] = useState(value)
  const focused = useRef(false)
  const timer = useRef<number>()
  const last = useRef(value)
  // 外から値が変わったら（取り込みなど）、編集中でなければ反映する
  useEffect(() => {
    if (!focused.current) { setText(value); last.current = value }
  }, [value])
  const flush = (v: string) => {
    clearTimeout(timer.current)
    if (v !== last.current) { last.current = v; save(v) }
  }
  const onChange = (v: string) => {
    setText(v)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => flush(v), delay)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  return {
    text,
    onChange,
    onFocus: () => { focused.current = true },
    onBlur: () => { focused.current = false; flush(text) },
  }
}

export function AutoField({ value, onSave, ...rest }: { value: string; onSave: (v: string) => void } & Omit<TextFieldProps, 'value' | 'onChange'>) {
  const a = useAutosave(value, onSave)
  return <TextField size="small" fullWidth {...rest} value={a.text} onChange={(e) => a.onChange(e.target.value)} onFocus={a.onFocus} onBlur={a.onBlur} />
}

/** 見出しとして見せる名前欄。ホバーで枠を出して編集できることを示す。 */
export function TitleField({ value, onSave, sx }: { value: string; onSave: (v: string) => void; sx?: SxProps }) {
  const { t } = useTranslation()
  const a = useAutosave(value, (v) => v.trim() && onSave(v.trim()))
  return (
    <InputBase
      value={a.text}
      onChange={(e) => a.onChange(e.target.value)}
      onFocus={a.onFocus}
      onBlur={(e) => { if (!a.text.trim()) a.onChange(value); a.onBlur(); e.currentTarget.scrollLeft = 0 }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
      placeholder={t('ui.enterName')}
      fullWidth
      sx={{
        fontSize: 22, fontWeight: 700, px: 1, mx: -1, borderRadius: 1.5, border: 1, borderColor: 'transparent',
        '&:hover': { borderColor: 'divider' }, '&.Mui-focused': { borderColor: 'primary.main' }, ...sx,
      }}
    />
  )
}
