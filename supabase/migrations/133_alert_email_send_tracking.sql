-- NULL lease_token identifies legacy rows with unknown delivery state. Keep
-- them suppressed rather than guessing whether the provider already sent.
alter table public.alert_email_deliveries
  add column lease_token uuid,
  add column lease_until timestamptz,
  add column sent_at timestamptz;
