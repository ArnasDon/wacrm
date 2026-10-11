# WhatsApp Integrated Demo Request Form Design

**Date**: 2026-10-12  
**Status**: Approved  
**Topic**: Landing Page Demo Form to WhatsApp Integration (Capture + Redirect)

---

## 1. Context & Motivation

The Flairtek WARCM landing page has a "Request a Live Demo & Consultation" form (`src/landingpage/components/DemoForm.tsx`) that submits lead information via a POST request to `/api/landingpage/enquiry`.

Prospects seeking demos expect immediate engagement. Replacing a purely passive email/database submission with an instant WhatsApp conversation creates a direct channel to Flairtek sales while ensuring lead information is pre-filled and sent cleanly.

---

## 2. Approach: Capture, then WhatsApp (Approach 2)

We implement a two-step hybrid approach:
1. **Lead Capture**: The form submits lead data via `POST /api/landingpage/enquiry` so internal logging/storage retains record of every enquiry.
2. **Instant WhatsApp Launch**: Immediately upon receiving confirmation (or on form submit completion), the client generates a customized `wa.me` URL with formatted lead information and opens WhatsApp in a new tab/window (`_blank`).
3. **Graceful Fallback**: If popup blockers prevent opening WhatsApp automatically, or if the user needs to re-trigger it, the success screen shows an explicit "Open WhatsApp Chat" button with the generated link.

---

## 3. Architecture & Data Flow

### 3.1 Data Flow Sequence

```
[Prospect] 
   │ Fills form fields
   ▼
[DemoForm Component]
   │ 1. Submits POST /api/landingpage/enquiry
   ▼
[Backend API (/api/landingpage/enquiry)]
   │ 2. Validates fields, logs/saves lead record
   ▼
[DemoForm Component]
   │ 3. Formats WhatsApp pre-filled message string
   │ 4. Invokes window.open(whatsappUrl, "_blank")
   │ 5. Transitions to "success" state with direct link fallback
   ▼
[WhatsApp Web / App]
   Opens chat with +91 99676 70060 and pre-populated lead details
```

### 3.2 Pre-filled Message Template

The message uses encoded plain-text formatting:

```text
Hello Flairtek, I would like to request a live demo for WARCM.

• Name: {fullName}
• Business: {businessName}
• Email: {workEmail}
• Phone: {phone}
• Team Size: {teamSize || "Not specified"}
• Requirement: {primaryRequirement}
• Notes: {message || "None"}
```

WhatsApp destination number is drawn from `BUSINESS_DETAILS.whatsappUrl` in `src/landingpage/constants.ts` (`https://wa.me/919967670060`).

---

## 4. Component Changes

### 4.1 `src/landingpage/components/DemoForm.tsx`
- **Button Styling & Labeling**:
  - Replace "Request a Demo" button label with "Request Demo via WhatsApp".
  - Include the WhatsApp brand icon SVG beside the button text.
  - Apply WhatsApp brand styling or accent styling (`bg-[#25D366] hover:bg-[#20ba59] text-white`).
- **Submission Handler**:
  - Keep form validation for required fields (`fullName`, `businessName`, `workEmail`, `phone`, `primaryRequirement`).
  - Send POST request to `/api/landingpage/enquiry`.
  - On response, generate URL: `https://wa.me/919967670060?text=${encodeURIComponent(formattedMessage)}`.
  - Call `window.open(whatsappUrl, "_blank", "noopener,noreferrer")`.
  - Store generated `whatsappUrl` in component state for the success screen fallback.
- **Success State**:
  - Show confirmation: "Thank you for reaching out!".
  - Note: "We're redirecting you to WhatsApp to connect with our team directly."
  - Include an explicit action button: "Open WhatsApp Chat" pointing to the generated URL with target `_blank`.

---

## 5. Error Handling & Edge Cases

1. **Popup Blocker**:
   - Modern browsers may block `window.open` if asynchronous network latency exceeds browser thresholds.
   - The success screen always provides the prominent "Open WhatsApp Chat" button so the user can easily click to open it manually.
2. **API Failure**:
   - If `/api/landingpage/enquiry` returns a 500 error or network fails, we display an alert giving the user the option to launch WhatsApp directly anyway without losing their entered information.
3. **Empty Optional Fields**:
   - `teamSize` and `message` fallback to `"Not specified"` and `"None"` so the formatted message is neat and consistent.

---

## 6. Verification & Testing

1. **Unit / Component Verification**:
   - Verify all required fields validate properly before triggering submission.
   - Verify proper URL encoding for special characters, spaces, and line breaks in the pre-filled message.
   - Verify fallback button renders correctly in success state.
2. **End-to-End Test**:
   - Fill out sample demo request form.
   - Verify `/api/landingpage/enquiry` receives and logs lead data.
   - Verify WhatsApp opens with pre-filled message matching inputs.
