import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

type IntakeInput = {
  db: SupabaseClient
  accountId: string
  ownerUserId: string
  contactId: string
  conversationId: string
  phone: string
  phoneNumberId: string | null
  eventId: string
  body: string
  contentType: string
  mediaId: string | null
  mediaFilename: string | null
}
type Service = {
  service_code: string
  service_name: string
  required_documents: string[]
  required_fields: string[]
  requirements_note: string
}

const LABELS: Record<string, string> = {
  applicant_name: 'Applicant full name',
  father_or_guardian_name: "Father's / guardian's full name",
  date_of_birth: 'Date of birth (DD-MM-YYYY)',
  full_address: 'Full residential address',
  district: 'District',
  purpose: 'Purpose of the certificate',
  caste_category: 'Caste category',
  email_optional: 'Email address (or reply SKIP)',
}
const clean = (s: string, n = 300) => s.trim().replace(/[<>]/g, '').slice(0, n)
const fieldLabel = (s: string) => LABELS[s] ?? s.replace(/_/g, ' ')

async function sendText(input: IntakeInput, body: string) {
  const key = process.env.ENGAGE_API_KEY
  if (!key) throw new Error('ENGAGE_API_KEY is not configured')
  const response = await fetch('https://engage.shwastik.com/v1/messages', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'janseva-intake-' + input.eventId,
    },
    body: JSON.stringify({
      to: input.phone.replace(/^\+/, ''),
      ...(input.phoneNumberId ? { phone_number_id: input.phoneNumberId } : {}),
      type: 'text',
      text: { body: body.slice(0, 3500) },
    }),
    signal: AbortSignal.timeout(15000),
    cache: 'no-store',
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(String(payload?.error?.message ?? payload?.message ?? 'WhatsApp send failed').slice(0, 500))
  if (typeof payload?.id !== 'string') throw new Error('WhatsApp provider returned no message id')
  const { error } = await input.db.from('messages').upsert({
    conversation_id: input.conversationId,
    sender_type: 'bot',
    content_type: 'text',
    content_text: body.slice(0, 3500),
    message_id: payload.id,
    status: 'sending',
    ai_generated: false,
  }, { onConflict: 'conversation_id,message_id', ignoreDuplicates: true })
  if (error) throw error
}

async function getServices(db: SupabaseClient, accountId: string) {
  const { data, error } = await db.from('csc_service_catalog')
    .select('service_code,service_name,required_documents,required_fields,requirements_note')
    .eq('account_id', accountId).eq('active', true).order('service_name')
  if (error) throw error
  return (data ?? []) as Service[]
}

function menu(services: Service[]) {
  return ['Please choose a CSC service by replying with its number:',
    ...services.map((s, i) => (i + 1) + '. ' + s.service_name),
    '', 'Type MENU any time to see this list again.'].join('\n')
}

async function startService(input: IntakeInput, service: Service, session: any) {
  const { data: contact, error: contactError } = await input.db.from('contacts')
    .select('name,phone').eq('id', input.contactId).eq('account_id', input.accountId).single()
  if (contactError) throw contactError
  const reference = 'WA-' + input.eventId.replace(/[^a-zA-Z0-9]/g, '').slice(-12).toUpperCase()
  const name = clean(contact.name || 'WhatsApp applicant', 160)
  const { data: request, error } = await input.db.from('service_requests').insert({
    account_id: input.accountId,
    created_by_user_id: input.ownerUserId,
    reference_id: reference,
    applicant_name: name.length >= 2 ? name : 'WhatsApp applicant',
    phone: contact.phone || input.phone,
    service_type: service.service_code,
    status: 'pending',
    priority: 'normal',
    notes: 'Created automatically from WhatsApp. Awaiting applicant details and documents. CSC operator must verify all information and current official requirements.',
    documents_required: service.required_documents,
    documents_received: [],
    contact_id: input.contactId,
    conversation_id: input.conversationId,
    applicant_details: {},
    intake_status: 'collecting_details',
  }).select('id,reference_id').single()
  if (error) throw error
  const firstField = service.required_fields[0] ?? 'applicant_name'
  const { error: sessionError } = await input.db.from('csc_whatsapp_intake_sessions').update({
    service_request_id: request.id,
    state: 'collect_details',
    current_field: firstField,
    details: session.details ?? {},
    missing_documents: service.required_documents,
    received_documents: [],
    updated_at: new Date().toISOString(),
    last_customer_message_at: new Date().toISOString(),
  }).eq('id', session.id)
  if (sessionError) throw sessionError
  await sendText(input, 'You selected ' + service.service_name + '.\nYour draft application reference is ' + request.reference_id + '.\n\nPlease provide: ' + fieldLabel(firstField) + '.')
}

async function handleMedia(input: IntakeInput, session: any) {
  if (session.state !== 'collect_documents' || !session.service_request_id || !input.mediaId) {
    await sendText(input, 'Please select a service and complete the requested details before sending documents. Type MENU to start again.')
    return
  }
  const key = process.env.ENGAGE_API_KEY
  if (!key) throw new Error('ENGAGE_API_KEY is not configured')
  const response = await fetch('https://engage.shwastik.com/v1/media/' + encodeURIComponent(input.mediaId) + '/content', {
    headers: { Authorization: 'Bearer ' + key },
    signal: AbortSignal.timeout(20000),
    cache: 'no-store',
  })
  if (!response.ok) throw new Error('Could not download WhatsApp media (' + response.status + ')')
  const mime = (response.headers.get('content-type') ?? '').split(';')[0].toLowerCase()
  const extensions: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }
  if (!extensions[mime]) {
    await sendText(input, 'Please send documents as PDF, JPG or PNG files only.')
    return
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!bytes.byteLength || bytes.byteLength > 10 * 1024 * 1024) {
    await sendText(input, 'This file is empty or larger than 10 MB. Please send a smaller PDF, JPG or PNG.')
    return
  }
  const filename = clean(input.mediaFilename || ('whatsapp-document.' + extensions[mime]), 180).replace(/[^a-zA-Z0-9._-]/g, '_')
  const path = input.accountId + '/' + session.service_request_id + '/' + randomUUID() + '.' + extensions[mime]
  const { error: uploadError } = await input.db.storage.from('csc-documents').upload(path, bytes, {
    contentType: mime, cacheControl: '0', upsert: false,
  })
  if (uploadError) throw uploadError
  const { error: recordError } = await input.db.from('service_request_documents').insert({
    account_id: input.accountId,
    service_request_id: session.service_request_id,
    storage_path: path,
    file_name: filename,
    mime_type: mime,
    file_size_bytes: bytes.byteLength,
    uploaded_by_user_id: input.ownerUserId,
    consent_confirmed: true,
  })
  if (recordError) {
    await input.db.storage.from('csc-documents').remove([path])
    throw recordError
  }
  const caption = clean(input.body, 120)
  const missingBefore = session.missing_documents ?? []
  const matched = caption
    ? missingBefore.filter((required: string) =>
        caption.toLowerCase().includes(required.toLowerCase()) || required.toLowerCase().includes(caption.toLowerCase()))
    : []
  const received = Array.from(new Set([...(session.received_documents ?? []), ...(matched.length ? matched : [caption || filename])]))
  const missing = missingBefore.filter((required: string) => !matched.includes(required))
  const { error: sessionError } = await input.db.from('csc_whatsapp_intake_sessions').update({
    received_documents: received, missing_documents: missing, updated_at: new Date().toISOString(),
    last_customer_message_at: new Date().toISOString(),
  }).eq('id', session.id)
  if (sessionError) throw sessionError
  const { error: requestError } = await input.db.from('service_requests').update({
    documents_received: received, updated_at: new Date().toISOString(),
  }).eq('id', session.service_request_id).eq('account_id', input.accountId)
  if (requestError) throw requestError
  const remaining = missing.length
    ? 'Still listed as pending:\n' + missing.map((x: string) => '• ' + x).join('\n') + '\n\nSend the next file with a caption naming it (for example: Address proof). Reply DONE to submit for operator review.'
    : 'The checklist appears to have been received. Reply DONE to send your application for operator review.'
  await sendText(input, 'Your file has been received and stored privately. The CSC operator must verify it; upload does not mean approval.\n\n' + remaining)
}

export async function handleCscWhatsAppIntake(input: IntakeInput) {
  const { data: existing, error } = await input.db.from('csc_whatsapp_intake_sessions')
    .select('*').eq('account_id', input.accountId).eq('conversation_id', input.conversationId).maybeSingle()
  if (error) throw error
  let session = existing
  if (!session) {
    const { data, error: insertError } = await input.db.from('csc_whatsapp_intake_sessions').insert({
      account_id: input.accountId, conversation_id: input.conversationId,
      contact_id: input.contactId, state: 'welcome',
    }).select('*').single()
    if (insertError) throw insertError
    session = data
  }
  if (input.contentType !== 'text') {
    await handleMedia(input, session)
    return
  }
  const message = clean(input.body, 1000)
  const normalized = message.toLowerCase()

  if (['stop', 'pause', 'human', 'agent'].includes(normalized)) {
    await input.db.from('csc_whatsapp_intake_sessions').update({
      state: 'paused', updated_at: new Date().toISOString(),
    }).eq('id', session.id)
    await input.db.from('conversations').update({
      ai_autoreply_disabled: true,
      ai_handoff_summary: 'Customer requested a human CSC operator or paused the automated assistant.',
      updated_at: new Date().toISOString(),
    }).eq('id', input.conversationId).eq('account_id', input.accountId)
    await sendText(input, 'The automated assistant is paused. A CSC operator will review your message and take over.')
    return
  }
  if (normalized === 'menu' || normalized === 'services') {
    if (session.details?.consent_confirmed !== true) {
      await sendText(input, 'Welcome to JANSEVA AI CSC Services. Reply YES to consent to sharing the information and documents you send with this CSC for processing and secure storage.')
      return
    }
    const services = await getServices(input.db, input.accountId)
    await input.db.from('csc_whatsapp_intake_sessions').update({
      state: 'choose_service', updated_at: new Date().toISOString(),
    }).eq('id', session.id)
    await sendText(input, menu(services))
    return
  }
  if (session.state === 'welcome') {
    if (!['yes', 'y', 'agree', 'i agree', 'haan', 'ha', 'ji'].includes(normalized)) {
      await sendText(input, 'Welcome to JANSEVA AI CSC Services. I can help with certificates and other CSC services through WhatsApp.\n\nReply YES to confirm that you agree to share the information and documents you send with this CSC for processing and secure storage. A CSC operator will review your application. Type STOP to pause the bot.')
      return
    }
    const details = { ...(session.details ?? {}), consent_confirmed: true, consent_recorded_at: new Date().toISOString() }
    const { error: updateError } = await input.db.from('csc_whatsapp_intake_sessions').update({
      state: 'choose_service', details, updated_at: new Date().toISOString(),
      last_customer_message_at: new Date().toISOString(),
    }).eq('id', session.id)
    if (updateError) throw updateError
    await sendText(input, 'Thank you. Your consent has been recorded for this CSC request.\n\n' + menu(await getServices(input.db, input.accountId)))
    return
  }

  if (session.state === 'choose_service') {
    const services = await getServices(input.db, input.accountId)
    const index = Number.parseInt(normalized, 10) - 1
    const selected = Number.isInteger(index) && index >= 0 && index < services.length
      ? services[index] : services.find((s) => s.service_code === normalized)
    if (!selected) {
      await sendText(input, menu(services))
      return
    }
    await startService(input, selected, session)
    return
  }
  if (session.state === 'collect_details' && session.service_request_id) {
    const field = session.current_field as string | null
    if (!field) {
      await sendText(input, 'Please type MENU to view services or HUMAN to speak with the CSC operator.')
      return
    }
    if (field === 'email_optional' && normalized !== 'skip' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message)) {
      await sendText(input, 'Please enter a valid email address or reply SKIP.')
      return
    }
    if (field !== 'email_optional' && message.length < 2) {
      await sendText(input, 'Please enter a valid ' + fieldLabel(field).toLowerCase() + '.')
      return
    }
    const details = { ...(session.details ?? {}), [field]: field === 'email_optional' && normalized === 'skip' ? '' : message }
    const { data: request } = await input.db.from('service_requests').select('service_type')
      .eq('id', session.service_request_id).eq('account_id', input.accountId).single()
    const { data: service } = await input.db.from('csc_service_catalog')
      .select('required_fields,required_documents').eq('account_id', input.accountId)
      .eq('service_code', request?.service_type).maybeSingle()
    const remainingFields = (service?.required_fields ?? []).filter((f: string) => f !== field)
    const nextField = remainingFields[0] ?? null
    const update: Record<string, unknown> = {
      applicant_details: details,
      intake_status: nextField ? 'collecting_details' : 'collecting_documents',
      updated_at: new Date().toISOString(),
    }
    if (typeof details.applicant_name === 'string' && details.applicant_name.length >= 2) update.applicant_name = details.applicant_name
    const { error: requestError } = await input.db.from('service_requests').update(update)
      .eq('id', session.service_request_id).eq('account_id', input.accountId)
    if (requestError) throw requestError
    const { error: sessionError } = await input.db.from('csc_whatsapp_intake_sessions').update({
      details, current_field: nextField, state: nextField ? 'collect_details' : 'collect_documents',
      updated_at: new Date().toISOString(), last_customer_message_at: new Date().toISOString(),
    }).eq('id', session.id)
    if (sessionError) throw sessionError
    if (nextField) {
      await sendText(input, 'Thank you. Next, please provide: ' + fieldLabel(nextField) + '.')
    } else {
      const docs = service?.required_documents ?? []
      await sendText(input, 'Thank you. Your details have been saved.\n\nPlease send these documents one by one as PDF, JPG or PNG, with a short caption naming each document:\n' +
        docs.map((x: string) => '• ' + x).join('\n') +
        '\n\nThese are indicative requirements. The CSC operator will verify the current official checklist. Reply DONE when finished.')
    }
    return
  }
  if (session.state === 'collect_documents' && session.service_request_id) {
    if (normalized === 'done') {
      const missing = Array.isArray(session.missing_documents) ? session.missing_documents : []
      const operatorNote = missing.length
        ? 'Customer completed WhatsApp intake with documents still listed as pending: ' + missing.join('; ') + '. CSC operator must review the uploaded files, request any missing items, and verify all details before official submission.'
        : 'Customer completed WhatsApp intake. CSC operator must verify all details and documents before official submission.'
      const { error: reqError } = await input.db.from('service_requests').update({
        intake_status: 'operator_review',
        notes: operatorNote,
        updated_at: new Date().toISOString(),
      }).eq('id', session.service_request_id).eq('account_id', input.accountId)
      if (reqError) throw reqError
      const { error: sessionError } = await input.db.from('csc_whatsapp_intake_sessions').update({
        state: 'operator_review', updated_at: new Date().toISOString(),
      }).eq('id', session.id)
      if (sessionError) throw sessionError
      const customerMessage = missing.length
        ? 'Thank you. Your application has been sent to the CSC operator for review. Some documents are still listed as pending, so the operator may contact you here if anything else is needed.'
        : 'Thank you. Your application has been sent to the CSC operator for review. We will update you here on WhatsApp after the operator changes its status.'
      await sendText(input, customerMessage)
      return
    }
    const missing = session.missing_documents ?? []
    await sendText(input, 'Your application is still collecting documents. ' +
      (missing.length ? 'Please send: ' + missing.join('; ') : 'Reply DONE when finished.') +
      ' Reply HUMAN if you need assistance.')
    return
  }
  if (session.state === 'operator_review') {
    await sendText(input, 'Your application is with the CSC operator for review. We will send an update here when its status changes. Reply HUMAN if you need assistance.')
    return
  }
  await sendText(input, 'The automated intake is paused. Reply MENU to view services or HUMAN to request the CSC operator.')
}
