import { NextResponse } from "next/server";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { message: "Invalid request payload." },
        { status: 400 }
      );
    }

    const {
      fullName,
      businessName,
      workEmail,
      phone,
      primaryRequirement,
      expectedMonthlyVolume,
      monthlyVolume,
      aiFeatures,
      campaign,
      teamSize,
      message,
    } = body as Record<string, string | undefined>;

    if (!fullName?.trim() || !businessName?.trim() || !workEmail?.trim() || !phone?.trim() || !primaryRequirement?.trim()) {
      return NextResponse.json(
        { message: "Please fill in all required fields (Name, Business Name, Work Email, Phone, and Primary Requirement)." },
        { status: 400 }
      );
    }

    // Basic email format check
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(workEmail.trim())) {
      return NextResponse.json(
        { message: "Please provide a valid work email address." },
        { status: 400 }
      );
    }

    // Validate aiFeatures if provided
    const validAiChoices = ["Yes", "No", "Not sure", ""];
    const sanitizedAiFeatures = aiFeatures && validAiChoices.includes(aiFeatures) ? aiFeatures : (aiFeatures || "N/A");

    const leadRecord = {
      fullName: fullName.trim(),
      businessName: businessName.trim(),
      workEmail: workEmail.trim().toLowerCase(),
      phone: phone.trim(),
      primaryRequirement: primaryRequirement.trim(),
      expectedMonthlyVolume: (expectedMonthlyVolume || monthlyVolume || "N/A").trim(),
      aiFeatures: sanitizedAiFeatures,
      campaign: campaign?.trim() || "WARCM Organic Enquiry",
      teamSize: teamSize?.trim() || "N/A",
      message: message?.trim() || "N/A",
      timestamp: new Date().toISOString(),
      source: "website_landingpage",
    };

    // Log enquiry record securely for backend integration / CRM sync
    console.log("New Landing Page Enquiry / Lead Captured:", leadRecord);

    return NextResponse.json(
      {
        success: true,
        message: "Enquiry submitted successfully.",
        data: {
          leadId: `lead_${Date.now()}`,
          campaign: leadRecord.campaign,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("Error processing enquiry:", error);
    return NextResponse.json(
      { message: "Internal server error. Please try again or reach out on WhatsApp." },
      { status: 500 }
    );
  }
}

