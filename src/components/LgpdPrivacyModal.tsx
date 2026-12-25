import { useEffect } from 'react';
import { HardDrive, Lock, ShieldCheck, Trash2, X } from 'lucide-react';
import { COMPANY_CONFIG } from '../features/audit';

interface LgpdPrivacyModalProps {
  open: boolean;
  onClose: () => void;
}

export function LgpdPrivacyModal({ open, onClose }: LgpdPrivacyModalProps) {
  useEffect(() => {
    if (!open) return;
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lgpd-modal-title"
    >
      <div
        className="absolute inset-0 bg-header-navy/60"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative w-full max-w-2xl max-h-[88vh] bg-surface-card border border-outline rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <header className="px-5 py-4 bg-header-navy text-on-header-navy flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 id="lgpd-modal-title" className="font-headline text-[16px] font-bold truncate">
                Privacidade, Segurança Local &amp; Conformidade LGPD
              </h2>
              <p className="font-body text-[12px] text-header-navy-muted truncate">
                Arquitetura 100% Client-Side • Zero transmissão externa de dados fiscais
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal de privacidade"
            className="p-2 rounded-lg text-header-navy-muted hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-4 bg-surface">
          <section className="bg-surface-card border border-outline rounded-xl p-4 flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-success-container text-on-success-container flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1">
              <h3 className="font-title text-[14px] font-semibold text-on-surface">
                1. Processamento Exclusivo na Memória RAM do Navegador
              </h3>
              <p className="font-body text-[13px] leading-5 text-on-surface-muted">
                Todos os arquivos PDF (DANFEs e Boletos), chaves de acesso NF-e, CNPJs, valores e
                dados cadastrais das empresas{' '}
                <strong className="text-on-surface">{COMPANY_CONFIG['0202'].name}</strong> (CNPJ{' '}
                <span className="font-mono">{COMPANY_CONFIG['0202'].cnpjFormatted}</span>) e{' '}
                <strong className="text-on-surface">{COMPANY_CONFIG['0301'].name}</strong> (CNPJ{' '}
                <span className="font-mono">{COMPANY_CONFIG['0301'].cnpjFormatted}</span>) e de seus
                respectivos destinatários são lidos e montados localmente no seu navegador via{' '}
                <code className="font-mono text-[12px]">pdfjs-dist</code> (somente-leitura) e{' '}
                <code className="font-mono text-[12px]">pdf-lib</code> (clonagem binária).
              </p>
            </div>
          </section>

          <section className="bg-surface-card border border-outline rounded-xl p-4 flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1">
              <h3 className="font-title text-[14px] font-semibold text-on-surface">
                2. Zero Envio para Servidores, APIs ou Bancos de Dados
              </h3>
              <p className="font-body text-[13px] leading-5 text-on-surface-muted">
                Esta aplicação não realiza upload de arquivos nem envia dados fiscais ou pessoais
                para APIs externas, modelos de IA ou bancos em nuvem. As políticas de segurança HTTP
                (CSP, HSTS, <code className="font-mono text-[12px]">X-Frame-Options</code> e
                bloqueio de indexação/crawlers) protegem o ambiente contra exfiltração,
                enquadramento indevido e robôs automatizados.
              </p>
            </div>
          </section>

          <section className="bg-surface-card border border-outline rounded-xl p-4 flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-surface-subtle text-on-surface flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1">
              <h3 className="font-title text-[14px] font-semibold text-on-surface">
                3. Validação Binária e Descarte Imediato de Memória
              </h3>
              <p className="font-body text-[13px] leading-5 text-on-surface-muted">
                Antes de qualquer leitura, cada arquivo enviado passa por verificação de assinatura
                binária PDF (<code className="font-mono text-[12px]">%PDF-</code>) para garantir que
                apenas documentos PDF autênticos sejam processados, sem limite artificial de
                quantidade ou tamanho. Nenhum documento é gravado em disco ou{' '}
                <code className="font-mono text-[12px]">localStorage</code>: ao clicar em{' '}
                <strong className="text-on-surface">Limpar Carga</strong> ou fechar a aba, toda a
                memória alocada e URLs temporárias de download são imediatamente descartadas.
              </p>
            </div>
          </section>
        </div>

        <footer className="px-5 py-3.5 border-t border-outline bg-surface-card flex items-center justify-between gap-3 shrink-0">
          <span className="font-body text-[12px] text-on-surface-muted">
            Conformidade com a Lei Geral de Proteção de Dados (Lei nº 13.709/2018)
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-primary text-on-primary font-label text-[13px] font-semibold hover:bg-primary-hover transition-colors cursor-pointer"
          >
            Entendido
          </button>
        </footer>
      </div>
    </div>
  );
}
