import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useAuthStore } from '../../store/auth'
import { useNavigate, useSearchParams } from 'react-router-dom'

const addPhoneSchema = z.object({
  phoneNumber: z.string().min(1, 'Phone number is required')
})

type AddPhoneForm = z.infer<typeof addPhoneSchema>

function AddPhoneNumber() {
  const { sendPhoneOTP, loading } = useAuthStore()
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const email = searchParams.get('email') || ''

  const { register, handleSubmit, formState: { errors } } = useForm<AddPhoneForm>({
    resolver: zodResolver(addPhoneSchema)
  })

  const onSubmit = async (data: AddPhoneForm) => {
    try {
      setError(null)
      await sendPhoneOTP(data.phoneNumber, email)
      // Redirect to phone verification with phone number
      navigate(`/verify-phone-otp?email=${encodeURIComponent(email)}&phone=${encodeURIComponent(data.phoneNumber)}`)
    } catch (err: any) {
      setError(err.message)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 py-8">
      <div className="max-w-md w-full space-y-8 p-8 bg-white rounded-lg shadow">
        <div>
          <h2 className="text-center text-3xl font-bold text-gray-900">Add Your Phone Number</h2>
          <p className="text-center text-sm text-gray-600 mt-2">
            Please provide your phone number for account verification
          </p>
        </div>
        <form className="mt-8 space-y-6" onSubmit={handleSubmit(onSubmit)}>
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-600 px-4 py-3 rounded">
              {error}
            </div>
          )}
          <div>
            <label htmlFor="phoneNumber" className="block text-sm font-medium text-gray-700">
              Phone Number
            </label>
            <input
              {...register('phoneNumber')}
              type="tel"
              className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm focus:outline-none focus:ring-blue-500 focus:border-blue-500"
              placeholder="+1234567890"
            />
            {errors.phoneNumber && (
              <p className="mt-1 text-sm text-red-600">{errors.phoneNumber.message}</p>
            )}
          </div>
          <div className="space-y-3">
            <button
              type="submit"
              disabled={loading}
              className="w-full flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50"
            >
              {loading ? 'Sending...' : 'Send Verification Code'}
            </button>
            <button
              type="button"
              onClick={() => navigate('/onboarding')}
              className="w-full flex justify-center py-2 px-4 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
            >
              Skip for Now
            </button>
          </div>
        </form>
        <div className="text-center">
          <p className="text-sm text-gray-600">
            Phone verification helps secure your account. You can verify later from your profile.
          </p>
        </div>
      </div>
    </div>
  )
}

export default AddPhoneNumber