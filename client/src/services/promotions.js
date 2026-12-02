import API_BASE_URL from './api.js'
import { getToken } from './authStorage.js'

export const preparePromotion = async (fromClassId, toClassId, fromSessionId) => {
  const token = getToken()

  const response = await fetch(`${API_BASE_URL}/promotions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      fromClassId: Number(fromClassId),
      toClassId: toClassId === null || toClassId === '' ? null : Number(toClassId),
      fromSessionId: Number(fromSessionId),
    }),
  })

  const data = await response.json()

  if (!response.ok) {
    throw new Error(data.message || 'Failed to prepare promotion')
  }

  return data
}

export const updatePromotionDecision = async (promotionId, studentId, decision) => {
  const token = getToken()

  const response = await fetch(`${API_BASE_URL}/promotions/decision`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      promotionId: Number(promotionId),
      studentId: Number(studentId),
      decision,
    }),
  })

  const data = await response.json()

  if (!response.ok) {
    throw new Error(data.message || 'Failed to update promotion decision')
  }

  return data
}

export const finalizePromotion = async (promotionId) => {
  const token = getToken()

  const response = await fetch(`${API_BASE_URL}/promotions/finalize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      promotionId: Number(promotionId),
    }),
  })

  const data = await response.json()

  if (!response.ok) {
    throw new Error(data.message || 'Failed to finalize promotion')
  }

  return data
}

export const getPromotion = async (fromClassId, fromSessionId) => {
  const token = getToken()

  const params = new URLSearchParams({
    fromClassId: Number(fromClassId),
    fromSessionId: Number(fromSessionId),
  })

  const response = await fetch(`${API_BASE_URL}/promotions?${params}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  })

  const data = await response.json()

  if (!response.ok) {
    throw new Error(data.message || 'Failed to fetch promotion')
  }

  return data
}
