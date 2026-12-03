import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function jsonResponse(body: Record<string, string>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

function escapeHtml(value: string) {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  };
  return value.replace(/[&<>"']/g, character => entities[character]);
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Méthode non autorisée." }, 405);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization) {
    return jsonResponse({ error: "Connecte-toi à l’espace admin avant l’envoi." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseKey) {
    console.error("Configuration Supabase manquante pour la fonction d’e-mail.");
    return jsonResponse({ error: "La fonction d’e-mail n’est pas encore configurée." }, 500);
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    global: { headers: { Authorization: authorization } }
  });
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return jsonResponse({ error: "Ta session admin a expiré. Reconnecte-toi puis réessaie." }, 401);
  }

  let payload: {
    reservationId?: unknown;
    statut?: unknown;
  };
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "La demande d’envoi est invalide." }, 400);
  }

  if (!payload || typeof payload !== "object") {
    return jsonResponse({ error: "La demande d’envoi est invalide." }, 400);
  }
  const reservationId = payload.reservationId;
  const statut = payload.statut;
  if (
    (typeof reservationId !== "string" && typeof reservationId !== "number") ||
    (typeof reservationId === "string" && !reservationId.trim()) ||
    (typeof reservationId === "number" && !Number.isFinite(reservationId)) ||
    (statut !== "accepté" && statut !== "refusé")
  ) {
    return jsonResponse({ error: "Les informations du rendez-vous sont incomplètes." }, 400);
  }

  const { data: reservation, error: reservationError } = await supabase
    .from("reservations")
    .select("nom, email, date_rdv, heure_rdv, prestation")
    .eq("id", reservationId)
    .single();
  if (reservationError || !reservation) {
    console.error("La réservation n’est pas accessible pour l’envoi.", reservationError);
    return jsonResponse({ error: "Réservation introuvable ou accès refusé." }, 403);
  }

  const { nom, email, date_rdv, heure_rdv, prestation } = reservation;
  if (
    typeof nom !== "string" || typeof email !== "string" ||
    typeof date_rdv !== "string" || typeof heure_rdv !== "string" ||
    typeof prestation !== "string" || !email.trim() ||
    email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    return jsonResponse({ error: "L’adresse e-mail ou les informations du rendez-vous sont invalides." }, 400);
  }

  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM");
  if (!resendApiKey || !from) {
    console.error("Secrets RESEND_API_KEY ou EMAIL_FROM manquants.");
    return jsonResponse({ error: "Resend n’est pas encore configuré. Vérifie les secrets de la fonction." }, 500);
  }

  const accepted = statut === "accepté";
  const subject = accepted
    ? "Ton rendez-vous est confirmé — CD Beauty Lash"
    : "Mise à jour de ta demande — CD Beauty Lash";
  const safeName = escapeHtml(nom.trim());
  const safeService = escapeHtml(prestation);
  const safeDate = escapeHtml(date_rdv);
  const safeTime = escapeHtml(heure_rdv);
  const textMessage = accepted
    ? `Bonne nouvelle ${nom.trim()} ! Ton rendez-vous pour ${prestation}, le ${date_rdv} à ${heure_rdv}, est confirmé.`
    : `Bonjour ${nom.trim()}, ta demande de rendez-vous pour ${prestation}, le ${date_rdv} à ${heure_rdv}, n’a malheureusement pas pu être acceptée. Contacte CD Beauty Lash pour choisir un autre créneau.`;
  const htmlMessage = accepted
    ? `Bonne nouvelle ${safeName} ! Ton rendez-vous pour ${safeService}, le ${safeDate} à ${safeTime}, est confirmé.`
    : `Bonjour ${safeName}, ta demande de rendez-vous pour ${safeService}, le ${safeDate} à ${safeTime}, n’a malheureusement pas pu être acceptée. Contacte CD Beauty Lash pour choisir un autre créneau.`;
  const text = `${textMessage}\n\nCD Beauty Lash`;
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#29252a"><h1 style="color:#80552f">CD Beauty Lash</h1><p>${htmlMessage}</p><p>À bientôt !</p></div>`;

  const resendResponse = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${resendApiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ from, to: [email.trim()], subject, text, html })
  });
  if (!resendResponse.ok) {
    const responseBody = await resendResponse.json().catch(() => null);
    const resendMessage = responseBody && typeof responseBody.message === "string"
      ? responseBody.message
      : `Resend a refusé l’envoi (erreur ${resendResponse.status}).`;
    console.error("Échec d’envoi Resend.", resendResponse.status, resendMessage);
    return jsonResponse({ error: resendMessage }, 502);
  }

  return jsonResponse({ status: "sent" }, 200);
});
