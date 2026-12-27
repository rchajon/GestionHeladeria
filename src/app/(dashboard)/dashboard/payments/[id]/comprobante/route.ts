import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { voucherPath } from '@/lib/voucher'

const SEGUNDOS_DEL_ENLACE = 60

/** Abre un comprobante con un enlace que vence. La base decide si quien pregunta puede verlo. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()

  const { data } = await supabase.from('payments').select('voucher_url').eq('id', id).maybeSingle()
  const saved = (data as { voucher_url: string | null } | null)?.voucher_url
  if (!saved) return new NextResponse('Comprobante no encontrado.', { status: 404 })

  const { data: signed } = await supabase.storage
    .from('vouchers')
    .createSignedUrl(voucherPath(saved), SEGUNDOS_DEL_ENLACE)
  if (!signed) return new NextResponse('Comprobante no encontrado.', { status: 404 })

  return NextResponse.redirect(signed.signedUrl)
}
