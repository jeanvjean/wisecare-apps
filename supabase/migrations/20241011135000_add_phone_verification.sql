-- Add phone number and verification fields to auth.users
ALTER TABLE auth.users
ADD COLUMN phone_number TEXT,
ADD COLUMN is_phone_number_verified BOOLEAN DEFAULT FALSE;

-- Create index for phone number lookups
CREATE INDEX IF NOT EXISTS idx_auth_users_phone_number ON auth.users(phone_number);

-- Update RLS policies if needed (phone number should be readable by the user themselves)
-- Note: auth.users table has specific RLS policies, ensure phone_number is accessible appropriately