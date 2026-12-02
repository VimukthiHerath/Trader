-- Lets the reader count how many documents a company has had read today, so one account can't run up the AI bill.
alter table public.documents add column if not exists read_at timestamptz;
create index if not exists documents_company_read_idx on public.documents (company_id, read_at);
