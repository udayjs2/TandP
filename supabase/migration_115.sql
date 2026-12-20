-- v167: purchase request numbers + custom dress types for the Material module
create sequence if not exists purchase_request_no_seq;
alter table purchase_requests add column if not exists request_no integer;
-- number the existing requests in the order they were made
with ordered as (
  select id, row_number() over (order by created_at, id) + coalesce((select max(request_no) from purchase_requests), 0) as rn
  from purchase_requests where request_no is null
)
update purchase_requests p set request_no = o.rn from ordered o where p.id = o.id;
select setval('purchase_request_no_seq', coalesce((select max(request_no) from purchase_requests), 0) + 1, false);
alter table purchase_requests alter column request_no set default nextval('purchase_request_no_seq');
create unique index if not exists purchase_requests_request_no_key on purchase_requests (request_no);

-- dress types added by hand in CRM & Sales → Material: [{ "key": "d-frock", "label": "Frock", "like": "skirt" }]
-- "like" = the built-in garment its picture and default fabric use are based on (tshirt, pant, short, skirt)
alter table estimate_settings add column if not exists dress_types jsonb not null default '[]'::jsonb;
