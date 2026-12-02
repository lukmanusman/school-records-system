<script setup>
import { onMounted, ref } from 'vue'
import { getAcademicSessions } from '../services/academicSessions.js'
import { getClasses } from '../services/classes.js'
import {
  preparePromotion,
  updatePromotionDecision,
  finalizePromotion,
  getPromotion,
} from '../services/promotions.js'

const sessions = ref([])
const classes = ref([])
const promotion = ref(null)

const selectedSessionId = ref('')
const selectedClassId = ref('')

const isLoading = ref(false)
const isPreparing = ref(false)
const isFinalizing = ref(false)
const errorMessage = ref('')
const successMessage = ref('')

const loadData = async () => {
  isLoading.value = true
  errorMessage.value = ''

  try {
    const [sessionsData, classesData] = await Promise.all([getAcademicSessions(), getClasses()])

    sessions.value = sessionsData
    classes.value = classesData
  } catch (error) {
    console.error('Error loading promotion data:', error)
    errorMessage.value = error.message
  } finally {
    isLoading.value = false
  }
}

const handleSelectionChange = async () => {
  promotion.value = null
  successMessage.value = ''
  errorMessage.value = ''

  if (!selectedSessionId.value || !selectedClassId.value) {
    return
  }

  isLoading.value = true

  try {
    promotion.value = await getPromotion(selectedClassId.value, selectedSessionId.value)
  } catch (error) {
    if (error.message === 'No promotion has been prepared for this class and session') {
      promotion.value = null
    } else {
      errorMessage.value = error.message
    }
  } finally {
    isLoading.value = false
  }
}

const getNextClassId = (className) => {
  const progression = {
    JSS1: 'JSS2',
    JSS2: 'JSS3',
    JSS3: 'SS1',
    SS1: 'SS2',
    SS2: 'SS3',
  }

  const level = className.match(/^(JSS[1-3]|SS[1-3])/)
  if (!level || !progression[level[0]]) return null

  const nextClassName = className.replace(level[0], progression[level[0]])

  const nextClass = classes.value.find((item) => item.name === nextClassName)

  return nextClass?.id ?? null
}

const handlePreparePromotion = async () => {
  errorMessage.value = ''
  successMessage.value = ''
  isPreparing.value = true

  try {
    const schoolClass = classes.value.find((item) => item.id === Number(selectedClassId.value))

    const isSS3 = schoolClass?.name.startsWith('SS3')
    const toClassId = isSS3 ? null : getNextClassId(schoolClass.name)

    if (!isSS3 && !toClassId) {
      throw new Error('The corresponding next class was not found.')
    }

    const response = await preparePromotion(
      selectedClassId.value,
      toClassId,
      selectedSessionId.value,
    )

    successMessage.value = response.message || 'Promotion prepared successfully.'

    await handleSelectionChange()
  } catch (error) {
    console.error('Error preparing promotion:', error)
    errorMessage.value = error.message
  } finally {
    isPreparing.value = false
  }
}

const handleDecisionChange = async (studentId, decision) => {
  errorMessage.value = ''
  successMessage.value = ''

  try {
    await updatePromotionDecision(promotion.value.id, studentId, decision)

    successMessage.value = 'Promotion decision updated successfully.'

    await handleSelectionChange()
  } catch (error) {
    console.error('Error updating promotion decision:', error)
    errorMessage.value = error.message
    await handleSelectionChange()
  }
}

const handleFinalizePromotion = async () => {
  errorMessage.value = ''
  successMessage.value = ''
  isFinalizing.value = true

  try {
    const response = await finalizePromotion(promotion.value.id)

    successMessage.value = response.message || 'Promotion finalized successfully.'

    await handleSelectionChange()
  } catch (error) {
    console.error('Error finalizing promotion:', error)
    errorMessage.value = error.message
  } finally {
    isFinalizing.value = false
  }
}

onMounted(loadData)
</script>

<template>
  <div>
    <h1>Promotions</h1>

    <section>
      <h2>Select Academic Session and Class</h2>

      <form @submit.prevent>
        <label for="sessionId">Academic Session</label>
        <select id="sessionId" v-model="selectedSessionId" @change="handleSelectionChange" required>
          <option value="" disabled>Select an academic session</option>
          <option v-for="session in sessions" :key="session.id" :value="session.id">
            {{ session.name }}
          </option>
        </select>

        <label for="classId">Source Class</label>
        <select id="classId" v-model="selectedClassId" @change="handleSelectionChange" required>
          <option value="" disabled>Select a class</option>
          <option v-for="schoolClass in classes" :key="schoolClass.id" :value="schoolClass.id">
            {{ schoolClass.name }}
          </option>
        </select>
      </form>

      <div v-if="selectedSessionId && selectedClassId">
        <button
          v-if="!promotion && !isLoading"
          type="button"
          @click="handlePreparePromotion"
          :disabled="isPreparing"
        >
          {{ isPreparing ? 'Preparing...' : 'Prepare Promotion' }}
        </button>

        <p v-if="promotion">Promotion prepared for {{ promotion.fromClass.name }}.</p>

        <p v-if="promotion?.finalizedAt">Promotion decisions have been finalized.</p>

        <p v-if="promotion?.appliedAt">Promotion has already been applied.</p>
      </div>

      <section v-if="promotion">
        <h2>Student Promotion Decisions</h2>

        <p>Total students: {{ promotion.decisions.length }}</p>

        <table>
          <thead>
            <tr>
              <th>Admission Number</th>
              <th>Student</th>
              <th>Decision</th>
            </tr>
          </thead>

          <tbody>
            <tr v-for="item in promotion.decisions" :key="item.id">
              <td>{{ item.student.admissionNumber }}</td>

              <td>
                {{ item.student.firstName }}
                {{ item.student.surname }}
              </td>

              <td>
                <select
                  :value="item.decision"
                  @change="handleDecisionChange(item.studentId, $event.target.value)"
                  :disabled="!!promotion.finalizedAt || !!promotion.appliedAt"
                >
                  <option v-if="promotion.fromClass.name.startsWith('SS3')" value="GRADUATE">
                    Graduate
                  </option>

                  <template v-else>
                    <option value="PROMOTE">Promote</option>
                    <option value="REPEAT">Repeat</option>
                  </template>
                </select>
              </td>
            </tr>
          </tbody>
        </table>

        <button
          v-if="!promotion.finalizedAt && !promotion.appliedAt"
          type="button"
          @click="handleFinalizePromotion"
          :disabled="isFinalizing || promotion.decisions.length === 0"
        >
          {{ isFinalizing ? 'Finalizing...' : 'Finalize Promotion' }}
        </button>
      </section>

      <p v-if="isLoading">Loading sessions and classes...</p>
      <p v-if="errorMessage">{{ errorMessage }}</p>
    </section>
  </div>
</template>

<style scoped>
section {
  margin-bottom: 2rem;
}

form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

select,
button {
  padding: 0.5rem;
}

button {
  cursor: pointer;
}

button:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

table {
  width: 100%;
  border-collapse: collapse;
  margin-top: 1rem;
}

th,
td {
  padding: 0.75rem;
  text-align: left;
  border-bottom: 1px solid #ddd;
}
</style>
