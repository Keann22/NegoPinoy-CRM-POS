-- customers.preferred_honorific defaulted to 'Ma''am', so all 37,563 customers had it
-- (found 2026-11-30). The chatbot read it as a real preference and called men "Ma'am"
-- (3 men in a 40-chat backtest), and the persona AI never filled a real one
-- because it only fills empty fields. Every row was the default, so nothing real is lost.
-- Undo: UPDATE customers SET preferred_honorific = 'Ma''am' WHERE preferred_honorific IS NULL;

ALTER TABLE public.customers ALTER COLUMN preferred_honorific DROP DEFAULT;

UPDATE public.customers
SET preferred_honorific = NULL
WHERE preferred_honorific = 'Ma''am';
