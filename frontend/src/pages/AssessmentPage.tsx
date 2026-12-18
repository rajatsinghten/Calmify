import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { FlowProgress, GuidedFlow, flowOption, flowPrimary, flowSecondary } from '@/components/GuidedFlow';
import { useAuth } from '../contexts/AuthContext';
import { apiService } from '../services/api';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { 
  Loader2, 
  ClipboardList, 
  CheckCircle, 
  ArrowLeft, 
  ArrowRight, 
  Download,
  AlertTriangle,
  Info,
  Heart,
  MessageCircle,
  RefreshCw
} from "lucide-react";

// Questionnaire definitions
const questionnaires = {
  'GAD-7': {
    title: 'GAD-7 (Generalized Anxiety Disorder Assessment)',
    description: 'This questionnaire measures symptoms of generalized anxiety disorder.',
    questions: [
      'Feeling nervous, anxious, or on edge',
      'Not being able to stop or control worrying',
      'Worrying too much about different things',
      'Trouble relaxing',
      'Being so restless that it is hard to sit still',
      'Becoming easily annoyed or irritable',
      'Feeling afraid, as if something awful might happen'
    ],
    options: [
      { value: 0, text: 'Not at all' },
      { value: 1, text: 'Several days' },
      { value: 2, text: 'More than half the days' },
      { value: 3, text: 'Nearly every day' }
    ],
    timeframe: 'Over the last 2 weeks, how often have you been bothered by the following problems?',
    scoring: {
      thresholds: [
        { min: 0, max: 4, level: 'Minimal', description: 'Minimal anxiety', color: 'text-green-600' },
        { min: 5, max: 9, level: 'Mild', description: 'Mild anxiety', color: 'text-yellow-600' },
        { min: 10, max: 14, level: 'Moderate', description: 'Moderate anxiety', color: 'text-orange-600' },
        { min: 15, max: 21, level: 'Severe', description: 'Severe anxiety', color: 'text-red-600' }
      ]
    }
  },
  'PHQ-9': {
    title: 'PHQ-9 (Patient Health Questionnaire for Depression)',
    description: 'This questionnaire measures symptoms of depression.',
    questions: [
      'Little interest or pleasure in doing things',
      'Feeling down, depressed, or hopeless',
      'Trouble falling or staying asleep, or sleeping too much',
      'Feeling tired or having little energy',
      'Poor appetite or overeating',
      'Feeling bad about yourself or that you are a failure or have let yourself or your family down',
      'Trouble concentrating on things, such as reading the newspaper or watching television',
      'Moving or speaking so slowly that other people could have noticed. Or the opposite being so fidgety or restless that you have been moving around a lot more than usual',
      'Thoughts that you would be better off dead, or of hurting yourself'
    ],
    options: [
      { value: 0, text: 'Not at all' },
      { value: 1, text: 'Several days' },
      { value: 2, text: 'More than half the days' },
      { value: 3, text: 'Nearly every day' }
    ],
    timeframe: 'Over the last 2 weeks, how often have you been bothered by the following problems?',
    scoring: {
      thresholds: [
        { min: 0, max: 4, level: 'Minimal', description: 'Minimal depression', color: 'text-green-600' },
        { min: 5, max: 9, level: 'Mild', description: 'Mild depression', color: 'text-yellow-600' },
        { min: 10, max: 14, level: 'Moderate', description: 'Moderate depression', color: 'text-orange-600' },
        { min: 15, max: 19, level: 'Moderately severe', description: 'Moderately severe depression', color: 'text-red-600' },
        { min: 20, max: 27, level: 'Severe', description: 'Severe depression', color: 'text-red-800' }
      ]
    }
  },
  'GHQ-12': {
    title: 'GHQ-12 (General Health Questionnaire)',
    description: 'This questionnaire measures general psychological distress and wellbeing.',
    questions: [
      'Been able to concentrate on whatever you\'re doing?',
      'Lost much sleep over worry?',
      'Felt that you were playing a useful part in things?',
      'Felt capable of making decisions about things?',
      'Felt constantly under strain?',
      'Felt you couldn\'t overcome your difficulties?',
      'Been able to enjoy your normal day-to-day activities?',
      'Been able to face up to problems?',
      'Been feeling unhappy or depressed?',
      'Been losing confidence in yourself?',
      'Been thinking of yourself as a worthless person?',
      'Been feeling reasonably happy, all things considered?'
    ],
    options: [
      { value: 0, text: 'Better than usual' },
      { value: 1, text: 'Same as usual' },
      { value: 2, text: 'Less than usual' },
      { value: 3, text: 'Much less than usual' }
    ],
    timeframe: 'Have you recently:',
    scoring: {
      method: 'Likert scoring (0-3)',
      thresholds: [
        { min: 0, max: 11, level: 'Good', description: 'Good mental health', color: 'text-green-600' },
        { min: 12, max: 15, level: 'Mild distress', description: 'Mild psychological distress', color: 'text-yellow-600' },
        { min: 16, max: 20, level: 'Moderate distress', description: 'Moderate psychological distress', color: 'text-orange-600' },
        { min: 21, max: 36, level: 'Severe distress', description: 'Severe psychological distress', color: 'text-red-600' }
      ]
    }
  }
};

const impactQuestion = {
  text: 'If you checked off any problems, how difficult have these problems made it for you to do your work, take care of things at home, or get along with other people?',
  options: [
    { value: 0, text: 'Not difficult at all' },
    { value: 1, text: 'Somewhat difficult' },
    { value: 2, text: 'Very difficult' },
    { value: 3, text: 'Extremely difficult' }
  ]
};

export default function AssessmentPage() {
  const navigate = useNavigate();
  const { user, isAuthenticated, isLoading } = useAuth();
  
  const [currentSection, setCurrentSection] = useState<'intro' | 'GAD-7' | 'PHQ-9' | 'GHQ-12' | 'impact' | 'results' | 'existing'>('intro');
  const [currentQuestion, setCurrentQuestion] = useState(0);
  const [direction, setDirection] = useState('forward');
  const questionHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    questionHeading.current?.focus();
  }, [currentSection, currentQuestion]);
  const [answers, setAnswers] = useState<Record<string, Record<number, number>>>({
    'GAD-7': {},
    'PHQ-9': {},
    'GHQ-12': {}
  });
  const [impactAnswer, setImpactAnswer] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<any>(null);
  const [existingAssessment, setExistingAssessment] = useState<any>(null);
  const [hasExistingAssessment, setHasExistingAssessment] = useState(false);
  const [checkingExisting, setCheckingExisting] = useState(true);
  const [submittingAssessment, setSubmittingAssessment] = useState(false);
  const [assessmentStartTime, setAssessmentStartTime] = useState<Date>(new Date());

  useEffect(() => {
    // Wait for auth to finish loading before checking authentication
    if (isLoading) return;
    
    if (!isAuthenticated) {
      navigate('/login');
      return;
    }

    // Check if user is a patient (only patients can access assessments)
    if (user?.role && !['patient', 'student'].includes(user.role)) {
      navigate('/dashboard');
      return;
    }

    // Check for existing assessment
    checkForExistingAssessment();
  }, [isAuthenticated, user, navigate, isLoading]);

  const checkForExistingAssessment = async () => {
    try {
      setCheckingExisting(true);
      console.log('Checking for existing assessment...');
      const response = await apiService.getLatestAssessment();
      console.log('Assessment check response:', response);
      
      if (response.success && response.data?.hasAssessment) {
        console.log('Found existing assessment:', response.data.assessment);
        setExistingAssessment(response.data.assessment);
        setHasExistingAssessment(true);
        setCurrentSection('existing');
      } else {
        console.log('No existing assessment found');
        setHasExistingAssessment(false);
        setCurrentSection('intro'); // Explicitly set to intro if no existing assessment
      }
    } catch (error) {
      console.error('Error checking for existing assessment:', error);
      setHasExistingAssessment(false);
      setCurrentSection('intro'); // Explicitly set to intro on error
    } finally {
      setCheckingExisting(false);
    }
  };

  const calculateScore = (questionnaireType: keyof typeof questionnaires, questionnaireAnswers: Record<number, number>) => {
    const questions = questionnaires[questionnaireType].questions;
    let total = 0;
    
    for (let i = 1; i <= questions.length; i++) {
      total += questionnaireAnswers[i] || 0;
    }
    
    return total;
  };

  const getSeverityLevel = (questionnaireType: keyof typeof questionnaires, score: number) => {
    const thresholds = questionnaires[questionnaireType].scoring.thresholds;
    for (const threshold of thresholds) {
      if (score >= threshold.min && score <= threshold.max) {
        return threshold;
      }
    }
    return thresholds[thresholds.length - 1];
  };

  const handleAnswerChange = (value: string) => {
    const answerValue = parseInt(value);
    const questionNumber = currentQuestion + 1;
    
    if (currentSection === 'impact') {
      setImpactAnswer(answerValue);
      return;
    }
    
    setAnswers(prev => ({
      ...prev,
      [currentSection]: {
        ...prev[currentSection],
        [questionNumber]: answerValue
      }
    }));
  };

  const getCurrentQuestionnaireQuestions = () => {
    if (currentSection === 'impact') return [impactQuestion];
    if (currentSection in questionnaires) {
      return questionnaires[currentSection as keyof typeof questionnaires].questions.map((text, index) => ({
        number: index + 1,
        text
      }));
    }
    return [];
  };

  const getCurrentQuestionnaireOptions = () => {
    if (currentSection === 'impact') return impactQuestion.options;
    if (currentSection in questionnaires) {
      return questionnaires[currentSection as keyof typeof questionnaires].options;
    }
    return [];
  };

  const getCurrentAnswer = () => {
    if (currentSection === 'impact') return impactAnswer;
    if (currentSection in questionnaires) {
      return answers[currentSection]?.[currentQuestion + 1];
    }
    return undefined;
  };

  const getProgress = () => {
    const sections = ['GAD-7', 'PHQ-9', 'GHQ-12', 'impact'];
    const sectionIndex = sections.indexOf(currentSection);
    if (sectionIndex === -1) return 0;
    
    let totalQuestions = 0;
    let answeredQuestions = 0;
    
    sections.forEach((section, index) => {
      if (section === 'impact') {
        totalQuestions += 1;
        if (impactAnswer !== null) answeredQuestions += 1;
      } else if (section in questionnaires) {
        const questionnaire = questionnaires[section as keyof typeof questionnaires];
        totalQuestions += questionnaire.questions.length;
        const sectionAnswers = answers[section] || {};
        answeredQuestions += Object.keys(sectionAnswers).length;
      }
    });
    
    return Math.round((answeredQuestions / totalQuestions) * 100);
  };

  const handleNext = () => {
    setDirection('forward');
    const questions = getCurrentQuestionnaireQuestions();
    
    if (currentQuestion < questions.length - 1) {
      setCurrentQuestion(prev => prev + 1);
    } else {
      // Move to next section
      const sections = ['GAD-7', 'PHQ-9', 'GHQ-12', 'impact'];
      const currentIndex = sections.indexOf(currentSection);
      
      if (currentIndex < sections.length - 1) {
        setCurrentSection(sections[currentIndex + 1] as any);
        setCurrentQuestion(0);
      } else {
        calculateResults();
      }
    }
  };

  const handlePrevious = () => {
    setDirection('back');
    if (currentSection === 'GAD-7' && currentQuestion === 0) {
      setCurrentSection('intro');
      return;
    }
    if (currentQuestion > 0) {
      setCurrentQuestion(prev => prev - 1);
    } else {
      // Move to previous section
      const sections = ['GAD-7', 'PHQ-9', 'GHQ-12', 'impact'];
      const currentIndex = sections.indexOf(currentSection);
      
      if (currentIndex > 0) {
        const prevSection = sections[currentIndex - 1];
        setCurrentSection(prevSection as any);
        
        if (prevSection === 'impact') {
          setCurrentQuestion(0);
        } else if (prevSection in questionnaires) {
          const questionnaire = questionnaires[prevSection as keyof typeof questionnaires];
          setCurrentQuestion(questionnaire.questions.length - 1);
        }
      }
    }
  };

  const calculateResults = async () => {
    setLoading(true);
    
    try {
      const results: any = {
        scores: {},
        interpretations: {},
        overallSeverity: 'minimal',
        recommendations: [],
        impactLevel: impactAnswer
      };

      let maxSeverityLevel = 0;
      const severityLevels = ['Minimal', 'Mild', 'Moderate', 'Moderately severe', 'Severe'];

      // Calculate scores for each questionnaire
      Object.keys(questionnaires).forEach(type => {
        const questionnaireType = type as keyof typeof questionnaires;
        const score = calculateScore(questionnaireType, answers[type] || {});
        const interpretation = getSeverityLevel(questionnaireType, score);
        
        results.scores[type] = score;
        results.interpretations[type] = interpretation;
        
        const severityIndex = severityLevels.indexOf(interpretation.level);
        if (severityIndex > maxSeverityLevel) {
          maxSeverityLevel = severityIndex;
          results.overallSeverity = interpretation.level.toLowerCase();
        }
      });

      // Generate recommendations
      if (maxSeverityLevel >= 2) { // Moderate or higher
        results.recommendations.push('Consider speaking with a mental health professional');
        results.recommendations.push('Practice stress management techniques like meditation or deep breathing');
        results.recommendations.push('Maintain regular sleep schedule and physical activity');
      }
      
      if (maxSeverityLevel >= 3) { // Moderately severe or higher
        results.recommendations.push('Seek professional counseling or therapy');
        results.recommendations.push('Consider contacting a crisis helpline if needed');
      }

      if (impactAnswer && impactAnswer >= 2) {
        results.recommendations.push('Focus on functional improvement and daily activity management');
      }

      setResults(results);

      // Save assessment to database
      await saveAssessmentToDatabase(results);
      
      setCurrentSection('results');
    } catch (error) {
      console.error('Error calculating or saving results:', error);
      // Still show results even if save failed
      setCurrentSection('results');
    } finally {
      setLoading(false);
    }
  };

  const saveAssessmentToDatabase = async (calculatedResults: any) => {
    try {
      setSubmittingAssessment(true);

      // Prepare questionnaire data for submission
      const questionnaireData: any = {};
      Object.keys(questionnaires).forEach(type => {
        const questionnaireType = type as keyof typeof questionnaires;
        const questionnaire = questionnaires[questionnaireType];
        const score = calculatedResults.scores[type];
        const interpretation = calculatedResults.interpretations[type];

        // Convert answers to questions format
        const questions = questionnaire.questions.map((questionText, index) => ({
          questionNumber: index + 1,
          questionText,
          selectedValue: answers[type]?.[index + 1] || 0,
          selectedText: questionnaire.options[answers[type]?.[index + 1] || 0]?.text || ''
        }));

        questionnaireData[type] = {
          type,
          questions,
          totalScore: score,
          maxPossibleScore: questionnaire.questions.length * 3,
          severityLevel: interpretation
        };
      });

      // Prepare functional impact data
      const functionalImpactData = {
        questionText: impactQuestion.text,
        selectedValue: impactAnswer || 0,
        selectedText: impactQuestion.options[impactAnswer || 0]?.text || ''
      };

      // Determine max severity questionnaire
      let maxSeverityQuestionnaire = 'GAD-7';
      let maxSeverityValue = 0;
      Object.keys(calculatedResults.scores).forEach(type => {
        const score = calculatedResults.scores[type];
        if (score > maxSeverityValue) {
          maxSeverityValue = score;
          maxSeverityQuestionnaire = type;
        }
      });

      // Prepare overall results
      const overallResults = {
        overallSeverity: calculatedResults.overallSeverity,
        maxSeverityQuestionnaire,
        recommendations: calculatedResults.recommendations,
        riskFlags: []
      };

      // Calculate time to complete
      const timeToComplete = Math.round((new Date().getTime() - assessmentStartTime.getTime()) / 1000);

      // Submit to API
      const assessmentData = {
        questionnaires: questionnaireData,
        functionalImpact: functionalImpactData,
        overallResults,
        timeToComplete,
        startedAt: assessmentStartTime.toISOString(),
        deviceType: /Mobi|Android/i.test(navigator.userAgent) ? 'mobile' : 'desktop',
        notes: 'Comprehensive mental health assessment'
      };

      const response = await apiService.submitAssessment(assessmentData);
      
      if (response.success) {
        console.log('Assessment saved successfully:', response.data);
        // Update results with database response data
        setResults({
          ...calculatedResults,
          sessionId: response.data.assessment.sessionId,
          savedToDatabase: true
        });
        
        // Update the existing assessment data so user sees the latest result
        setExistingAssessment(response.data.assessment);
        setHasExistingAssessment(true);
        
      } else {
        console.error('Failed to save assessment:', response.error);
      }
    } catch (error) {
      console.error('Error saving assessment to database:', error);
      // Continue even if database save fails
    } finally {
      setSubmittingAssessment(false);
    }
  };

  const downloadPDF = () => {
    // Create PDF content
    const pdfContent = `
Mental Health Assessment Report
Generated on: ${new Date().toLocaleDateString()}

ASSESSMENT SCORES:
${Object.keys(questionnaires).map(type => {
  const score = results.scores[type];
  const interpretation = results.interpretations[type];
  return `${type}: ${score}/21 - ${interpretation.description}`;
}).join('\n')}

FUNCTIONAL IMPACT:
${impactAnswer !== null ? impactQuestion.options[impactAnswer].text : 'Not assessed'}

RECOMMENDATIONS:
${results.recommendations.map((rec: string, index: number) => `${index + 1}. ${rec}`).join('\n')}

IMPORTANT NOTE:
This assessment is for informational purposes only and should not replace professional medical advice.
If you are experiencing thoughts of self-harm or suicide, please contact emergency services immediately.
    `;

    // Create and download PDF (simplified version - in real app, use a proper PDF library)
    const element = document.createElement('a');
    const file = new Blob([pdfContent], { type: 'text/plain' });
    element.href = URL.createObjectURL(file);
    element.download = `mental-health-assessment-${new Date().toISOString().split('T')[0]}.txt`;
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };

  if (!isAuthenticated || (user?.role && !['patient', 'student'].includes(user.role))) {
    return (
      <GuidedFlow wide>
        <div className="max-w-4xl mx-auto p-6">
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>
              Access denied. Mental health assessments are only available to patients.
            </AlertDescription>
          </Alert>
          <Button onClick={() => navigate('/')} className="mt-4" variant="outline">
            <ArrowLeft className="h-4 w-4 mr-2" />
            Go Back
          </Button>
        </div>
      </GuidedFlow>
    );
  }

  if (checkingExisting) {
    return (
      <GuidedFlow wide>
        <div className="flex items-center justify-center min-h-48">
          <div className="flex items-center gap-2">
            <Loader2 className="h-6 w-6 animate-spin" />
            <span>Checking for existing assessment...</span>
          </div>
        </div>
      </GuidedFlow>
    );
  }

  if (currentSection === 'existing' && hasExistingAssessment && existingAssessment) {
    return (
      <GuidedFlow wide>
        <div className="register-step">
            <CardHeader className="px-0 pt-0 text-center">
              <div className="flex items-center justify-center gap-2 mb-4">
                <ClipboardList className="h-8 w-8 text-primary" />
                <CardTitle className="text-2xl">Previous Assessment Found</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-6 px-0 pb-0">
              <Alert>
                <Info className="h-4 w-4" />
                <AlertDescription>
                  You completed an assessment on{' '}
                  <strong>{new Date(existingAssessment.completedAt).toLocaleDateString()}</strong>.
                  Would you like to view your previous results or take a new assessment?
                </AlertDescription>
              </Alert>

              {/* Refresh button for checking latest assessment */}
              <div className="flex justify-center">
                <Button 
                  onClick={checkForExistingAssessment} 
                  variant="ghost" 
                  size="sm"
                  disabled={checkingExisting}
                  className="text-muted-foreground"
                >
                  {checkingExisting ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4 mr-2" />
                  )}
                  Refresh Assessment Status
                </Button>
              </div>

              <div className="grid gap-4">
                {Object.keys(existingAssessment.questionnaires).map(type => {
                  const questionnaire = existingAssessment.questionnaires[type];
                  return (
                    <Card key={type}>
                      <CardContent className="p-4">
                        <div className="flex justify-between items-center">
                          <h3 className="font-semibold">{type}</h3>
                          <span className={`text-lg font-bold ${questionnaire.severityLevel.color}`}>
                            {questionnaire.totalScore}/{questionnaire.maxPossibleScore}
                          </span>
                        </div>
                        <p className={`text-sm ${questionnaire.severityLevel.color}`}>
                          {questionnaire.severityLevel.description}
                        </p>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>

              <div className="flex flex-wrap justify-center gap-4">
                <Button 
                  onClick={() => {
                    setResults({
                      scores: Object.keys(existingAssessment.questionnaires).reduce((acc: any, type) => {
                        acc[type] = existingAssessment.questionnaires[type].totalScore;
                        return acc;
                      }, {}),
                      interpretations: Object.keys(existingAssessment.questionnaires).reduce((acc: any, type) => {
                        acc[type] = existingAssessment.questionnaires[type].severityLevel;
                        return acc;
                      }, {}),
                      overallSeverity: existingAssessment.overallResults.overallSeverity,
                      recommendations: existingAssessment.overallResults.recommendations,
                      impactLevel: existingAssessment.functionalImpact.selectedValue,
                      sessionId: existingAssessment.sessionId,
                      savedToDatabase: true,
                      isExistingResults: true
                    });
                    setImpactAnswer(existingAssessment.functionalImpact.selectedValue);
                    setCurrentSection('results');
                  }}
                  size="lg"
                >
                  <CheckCircle className="h-4 w-4 mr-2" />
                  View Previous Results
                </Button>
                <Button 
                  onClick={() => {
                    setAssessmentStartTime(new Date());
                    setCurrentSection('intro');
                    setHasExistingAssessment(false);
                    setExistingAssessment(null);
                    // Reset all answers
                    setAnswers({
                      'GAD-7': {},
                      'PHQ-9': {},
                      'GHQ-12': {}
                    });
                    setImpactAnswer(null);
                    setResults(null);
                  }}
                  variant="outline"
                  size="lg"
                >
                  <RefreshCw className="h-4 w-4 mr-2" />
                  Take New Assessment
                </Button>
                <Button onClick={() => navigate('/')} variant="ghost">
                  Return Home
                </Button>
              </div>
            </CardContent>
        </div>
      </GuidedFlow>
    );
  }

  if (currentSection === 'intro') {
    return (
      <GuidedFlow>
        <div className="register-step space-y-5" data-direction={direction}>
          <h1 ref={questionHeading} tabIndex={-1} className="font-display text-3xl font-medium outline-none">Mental Health Assessment</h1>
          <p className="text-sm text-[var(--color-ink-2)]">
            Answer one question at a time about anxiety, mood, and general wellbeing. The assessment is a screening tool and cannot provide a diagnosis.
          </p>
          <ul className="divide-y divide-[var(--color-rule)] rounded-[var(--radius-inner)] border border-[var(--color-rule)] bg-[var(--color-paper)]/65 px-4">
            {Object.entries(questionnaires).map(([key, questionnaire]) => (
              <li key={key} className="flex items-center justify-between gap-3 py-3 text-sm">
                <span>{questionnaire.title}</span>
                <span className="shrink-0 text-[var(--color-muted)]">{questionnaire.questions.length} questions</span>
              </li>
            ))}
            <li className="flex justify-between gap-3 py-3 text-sm">
              <span>Daily impact</span><span className="shrink-0 text-[var(--color-muted)]">1 question</span>
            </li>
          </ul>
          <Button className={`${flowPrimary} w-full`} onClick={() => {
            if (Object.values(answers).every((section) => !Object.keys(section).length)) {
              setAssessmentStartTime(new Date());
            }
            setDirection('forward');
            setCurrentSection('GAD-7');
          }}>Start Assessment <ArrowRight aria-hidden="true" /></Button>
        </div>
      </GuidedFlow>
    );
  }

  if (currentSection === 'results') {
    return (
      <GuidedFlow wide>
        <div className="register-step">
            <CardHeader className="px-0 pt-0 text-center">
              <div className="flex items-center justify-center gap-2 mb-4">
                <CheckCircle className="h-8 w-8 text-green-600" />
                <CardTitle className="text-2xl">Assessment Complete</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-6 px-0 pb-0">
              <div className="grid gap-6">
                <div className="text-center">
                  <h3 className="text-lg font-semibold mb-4">Your Results</h3>
                </div>

                {/* Individual questionnaire results */}
                <div className="grid gap-4">
                  {Object.keys(questionnaires).map(type => {
                    const score = results.scores[type];
                    const interpretation = results.interpretations[type];
                    const maxScore = questionnaires[type as keyof typeof questionnaires].questions.length * 3;
                    
                    return (
                      <Card key={type} className="border">
                        <CardContent className="p-4">
                          <div className="flex justify-between items-center mb-2">
                            <h4 className="font-semibold">{type}</h4>
                            <span className={`text-lg font-bold ${interpretation.color}`}>
                              {score}/{maxScore}
                            </span>
                          </div>
                          <div className="flex justify-between items-center">
                            <span className={`font-medium ${interpretation.color}`}>
                              {interpretation.description}
                            </span>
                            <span className="text-sm text-muted-foreground">
                              {interpretation.level}
                            </span>
                          </div>
                          <Progress 
                            value={(score / maxScore) * 100} 
                            className="mt-2"
                          />
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>

                {/* Functional impact */}
                {impactAnswer !== null && (
                  <Card>
                    <CardContent className="p-4">
                      <h4 className="font-semibold mb-2">Functional Impact</h4>
                      <p className="text-sm">
                        Daily functioning difficulty: <strong>{impactQuestion.options[impactAnswer].text}</strong>
                      </p>
                    </CardContent>
                  </Card>
                )}

                {/* Recommendations */}
                {results.recommendations.length > 0 && (
                  <Card>
                    <CardContent className="p-4">
                      <h4 className="font-semibold mb-3">Recommendations</h4>
                      <ul className="space-y-2">
                        {results.recommendations.map((rec: string, index: number) => (
                          <li key={index} className="flex items-start gap-2 text-sm">
                            <span className="text-primary mt-1">•</span>
                            <span>{rec}</span>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                )}

                {/* Crisis alert */}
                {results.overallSeverity === 'severe' && (
                  <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription>
                      <strong>Important:</strong> Your responses indicate you may be experiencing significant distress. 
                      Please consider reaching out to a mental health professional or crisis support service immediately.
                      If you're having thoughts of self-harm, please contact emergency services or a crisis hotline.
                    </AlertDescription>
                  </Alert>
                )}
              </div>

              <Separator />

              <div className="flex flex-wrap justify-center gap-4">
                <Button onClick={downloadPDF} variant="outline">
                  <Download className="h-4 w-4 mr-2" />
                  Download Report
                </Button>
                <Button onClick={() => navigate('/chatbot')}>
                  <MessageCircle className="h-4 w-4 mr-2" />
                  Talk to AI Assistant
                </Button>
                {['moderate', 'moderately severe', 'severe'].includes(results.overallSeverity) && (
                  <Button onClick={() => navigate('/peer/available')} variant="default">
                    <Heart className="h-4 w-4 mr-2" />
                    Connect with Support
                  </Button>
                )}
                <Button 
                  onClick={() => {
                    setAssessmentStartTime(new Date());
                    setCurrentSection('intro');
                    setResults(null);
                    setAnswers({
                      'GAD-7': {},
                      'PHQ-9': {},
                      'GHQ-12': {}
                    });
                    setImpactAnswer(null);
                  }} 
                  variant="outline"
                >
                  <RefreshCw className="h-4 w-4 mr-2" />
                  Take New Assessment
                </Button>
                <Button onClick={() => navigate('/')} variant="ghost">
                  Return Home
                </Button>
              </div>

              {results.savedToDatabase && !results.isExistingResults && (
                <div className="text-center">
                  <Alert className="max-w-md mx-auto">
                    <CheckCircle className="h-4 w-4" />
                    <AlertDescription>
                      Your assessment has been securely saved to your account.
                    </AlertDescription>
                  </Alert>
                </div>
              )}

              {results.isExistingResults && (
                <div className="text-center">
                  <Alert className="max-w-md mx-auto">
                    <Info className="h-4 w-4" />
                    <AlertDescription>
                      Showing results from your assessment on{' '}
                      {existingAssessment && new Date(existingAssessment.completedAt).toLocaleDateString()}.
                    </AlertDescription>
                  </Alert>
                </div>
              )}

              <div className="text-center text-xs text-muted-foreground">
                <p>
                  This assessment is for informational purposes only and should not replace professional medical advice.
                  Always consult with a qualified healthcare provider for proper diagnosis and treatment.
                </p>
              </div>
            </CardContent>
        </div>
      </GuidedFlow>
    );
  }

  if (loading) {
    return (
      <GuidedFlow wide>
        <div className="flex items-center justify-center min-h-48">
          <div className="flex flex-col items-center gap-4">
            <Loader2 className="h-8 w-8 animate-spin" />
            <span className="text-lg">Calculating your results...</span>
            {submittingAssessment && (
              <span className="text-sm text-muted-foreground">Saving to database...</span>
            )}
          </div>
        </div>
      </GuidedFlow>
    );
  }

  const questions = getCurrentQuestionnaireQuestions();
  const options = getCurrentQuestionnaireOptions();
  const currentAnswer = getCurrentAnswer();
  const isLastSection = currentSection === 'impact';
  const questionnaire = questionnaires[currentSection as keyof typeof questionnaires];
  const assessmentSections = ['GAD-7', 'PHQ-9', 'GHQ-12', 'impact'];
  const sectionIndex = assessmentSections.indexOf(currentSection);
  const sectionTitle = isLastSection ? 'Daily impact' : questionnaire?.title;

  return (
    <GuidedFlow>
      <FlowProgress value={getProgress()} label="Assessment progress"
        detail={`Part ${sectionIndex + 1} of ${assessmentSections.length} · Question ${currentQuestion + 1} of ${questions.length}`} />
      <div key={`${currentSection}-${currentQuestion}`} className="register-step space-y-4" data-direction={direction}>
        <p className="text-sm font-medium text-[var(--color-accent)]">{sectionTitle}</p>
        <h1 ref={questionHeading} tabIndex={-1} id="assessment-question" className="font-display text-2xl font-medium outline-none sm:text-3xl">
          {questions[currentQuestion]?.text}
        </h1>
        {!isLastSection && questionnaire?.timeframe && <p className="text-sm text-[var(--color-muted)]">{questionnaire.timeframe}</p>}
        <fieldset aria-labelledby="assessment-question" className="grid gap-2">
          {options.map((option) => (
            <label key={option.value} className={flowOption}>
              <input type="radio" name="assessment-answer" className="mt-0.5 accent-[var(--color-accent)]"
                value={option.value} checked={currentAnswer === option.value}
                onChange={(event) => handleAnswerChange(event.target.value)} />
              <span>{option.text}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <div className="mt-6 flex gap-3">
        <Button type="button" variant="outline" className={flowSecondary} onClick={handlePrevious}>
          <ArrowLeft aria-hidden="true" /> Back
        </Button>
        <Button type="button" className={`${flowPrimary} flex-1`} disabled={currentAnswer == null}
          onClick={isLastSection ? calculateResults : handleNext}>
          {isLastSection ? 'See results' : 'Continue'} <ArrowRight aria-hidden="true" />
        </Button>
      </div>
    </GuidedFlow>
  );
}
